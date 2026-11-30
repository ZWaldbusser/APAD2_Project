"""Durable rental plans: retries send identical protobufs and idempotency IDs.

Use shared MongoDB on ephemeral/multi-host deployments, or persistent SQLite on
one host. Never fall back to memory when the configured journal is unavailable.
"""
import hashlib
import json
import os
import sqlite3
from contextlib import closing
from functools import lru_cache
from pymongo import MongoClient, ReturnDocument
from pymongo.errors import PyMongoError
from pathlib import Path

from hardware import client, hardware_pb2 as messages


def _plan(key, prepare):
    plan = []
    for index, (method, request) in enumerate(prepare()):
        request.request_id = hashlib.sha256(f'{key}:{index}'.encode()).hexdigest()
        plan.append({'method': method, 'message': request.SerializeToString().hex()})
    return plan


def _execute(plan):
    for item in plan:
        message_type = {'CreateCheckout': messages.CreateCheckoutRequest, 'ReturnCheckout': messages.ReturnCheckoutRequest}[item['method']]
        request = message_type.FromString(bytes.fromhex(item['message']))
        client.call(item['method'], request)


@lru_cache(maxsize=4)
def _collection(uri, database):
    connection = MongoClient(uri, serverSelectionTimeoutMS=3000, connectTimeoutMS=3000, socketTimeoutMS=5000)
    return connection[database]['rental_replay']


def _mongo_replay(uri, key, fingerprint, prepare):
    try:
        rows = _collection(uri, os.getenv('RENTAL_REPLAY_MONGO_DATABASE', os.getenv('EDGE_MONGO_DATABASE', 'Haas_db')))
        row = rows.find_one({'_id': key})
        if row is None:
            row = rows.find_one_and_update({'_id': key}, {'$setOnInsert': {
                'fingerprint': fingerprint, 'plan': _plan(key, prepare), 'done': False,
            }}, upsert=True, return_document=ReturnDocument.AFTER)
        if row['fingerprint'] != fingerprint:
            raise client.HardwareServiceError('Request ID was already used for a different rental', 409)
        if not row['done']:
            # Every worker uses the winning immutable plan and identical upstream IDs.
            _execute(row['plan'])
            rows.update_one({'_id': key}, {'$set': {'done': True}})
    except PyMongoError as error:
        raise client.HardwareServiceError('Rental replay storage unavailable; action retained for retry', 503) from error


def replay(key, fingerprint, prepare):
    uri = os.getenv('RENTAL_REPLAY_MONGO_URI') or os.getenv('EDGE_MONGO_URI') or os.getenv('MONGO_URI')
    if uri and not os.getenv('RENTAL_REPLAY_DB'):
        return _mongo_replay(uri, key, fingerprint, prepare)
    path = Path(os.getenv('RENTAL_REPLAY_DB', str(Path(__file__).parent / 'instance' / 'rental-replay.sqlite3')))
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(path, timeout=60)) as db, db:
        db.execute('CREATE TABLE IF NOT EXISTS rentals (id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, plan TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0)')
        db.execute('BEGIN IMMEDIATE')
        row = db.execute('SELECT fingerprint, plan, done FROM rentals WHERE id = ?', (key,)).fetchone()
        if row:
            if row[0] != fingerprint:
                raise client.HardwareServiceError('Request ID was already used for a different rental', 409)
            if row[2]:
                return
            plan = json.loads(row[1])
        else:
            plan = _plan(key, prepare)
            db.execute('INSERT INTO rentals (id, fingerprint, plan) VALUES (?, ?, ?)', (key, fingerprint, json.dumps(plan)))
        # Commit the exact plan BEFORE contacting Hardware. Never recompute a partial return.
        db.commit()
        db.execute('BEGIN IMMEDIATE')
        if db.execute('SELECT done FROM rentals WHERE id = ?', (key,)).fetchone()[0]:
            return
        _execute(plan)
        db.execute('UPDATE rentals SET done = 1 WHERE id = ?', (key,))


def rental_key(user_id, agency, request_id):
    return hashlib.sha256(json.dumps([str(user_id), agency, request_id]).encode()).hexdigest()
