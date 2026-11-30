"""A multi-checkout return must retain its plan after partial success or restart."""
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import hardwareDatabase as hardware_db
from hardware import client, hardware_pb2 as messages
import rental_replay
from pymongo.errors import ConnectionFailure


class RentalReplayTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        env = patch.dict(os.environ, {'RENTAL_REPLAY_DB': str(Path(folder.name) / 'replay.sqlite3')})
        env.start()
        self.addCleanup(env.stop)
        self.params = dict(name='Monitor', quantity=3, project_id='P1', user_id='U1', hardware_id='H1', request_id='browser-uuid', agency='DAL')

    def test_checkout_completion_is_durable_and_rejects_changed_payload(self):
        with patch.object(client, 'call') as call:
            hardware_db.checkout_hardware(**self.params)
            hardware_db.checkout_hardware(**self.params)
            self.assertEqual(call.call_count, 1)
            self.assertTrue(call.call_args.args[1].request_id)
            with self.assertRaises(client.HardwareServiceError) as caught:
                hardware_db.checkout_hardware(**{**self.params, 'quantity': 4})
            self.assertEqual(caught.exception.status_code, 409)

    def test_partial_checkin_replays_identical_requests_without_relisting(self):
        records = [messages.Checkout(id='C1', quantity=2, version=1), messages.Checkout(id='C2', quantity=2, version=3)]
        with patch.object(client, 'outstanding_checkouts', return_value=records) as listing:
            with patch.object(client, 'call', side_effect=[None, client.HardwareServiceError('Lost response')]) as first:
                with self.assertRaises(client.HardwareServiceError):
                    hardware_db.checkin_hardware(**self.params)
                original = [args.args[1].SerializeToString() for args in first.call_args_list]
            # Live data has changed after the first partial return. It must not be used.
            listing.return_value = []
            with patch.object(client, 'call') as retry:
                hardware_db.checkin_hardware(**self.params)
                self.assertEqual([args.args[1].SerializeToString() for args in retry.call_args_list], original)
                self.assertNotEqual(retry.call_args_list[0].args[1].request_id, retry.call_args_list[1].args[1].request_id)
            self.assertEqual(listing.call_count, 1)
            with patch.object(client, 'call') as completed:
                hardware_db.checkin_hardware(**self.params)
                completed.assert_not_called()

    def test_excess_return_is_not_saved_as_success(self):
        with patch.object(client, 'outstanding_checkouts', return_value=[]), patch.object(client, 'call') as call:
            with self.assertRaises(client.HardwareServiceError):
                hardware_db.checkin_hardware(**self.params)
            call.assert_not_called()

    def test_mongo_retry_uses_winning_plan_and_does_not_prepare_again(self):
        request = messages.ReturnCheckoutRequest(checkout_id='original', quantity=2, expected_version=1)
        plan = rental_replay._plan('key', lambda: [('ReturnCheckout', request)])
        rows = Mock()
        rows.find_one.return_value = {'fingerprint': 'fp', 'plan': plan, 'done': False}
        prepare = Mock(side_effect=AssertionError('Must not recalculate a partial return'))
        with patch.object(rental_replay, '_collection', return_value=rows), patch.object(client, 'call') as call:
            rental_replay._mongo_replay('test-uri', 'key', 'fp', prepare)
            self.assertEqual(call.call_args.args[1].checkout_id, 'original')
            rows.update_one.assert_called_once_with({'_id': 'key'}, {'$set': {'done': True}})

    def test_mongo_outage_does_not_fall_back_or_mutate(self):
        rows = Mock()
        rows.find_one.side_effect = ConnectionFailure('offline')
        with patch.object(rental_replay, '_collection', return_value=rows), patch.object(client, 'call') as call:
            with self.assertRaises(client.HardwareServiceError) as caught:
                rental_replay._mongo_replay('test-uri', 'key', 'fp', Mock())
            self.assertEqual(caught.exception.status_code, 503)
            call.assert_not_called()


if __name__ == '__main__':
    unittest.main()
