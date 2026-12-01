"""Resolve Hardware vendor names against the authenticated Users vendor directory."""

from functools import lru_cache
import logging
import os
from time import monotonic

import grpc

from users import client, vendors_pb2, vendors_pb2_grpc

DEFAULT_TARGET = "apad-vendors-grpc.bluedesert-b9b6bdd4.westus.azurecontainerapps.io:443"

logger = logging.getLogger(__name__)
_LOOKUP_ERRORS = {
    grpc.StatusCode.DEADLINE_EXCEEDED: "The vendor directory lookup timed out. Try again.",
    grpc.StatusCode.UNAUTHENTICATED: "The vendor directory rejected this session. Sign in again.",
    grpc.StatusCode.PERMISSION_DENIED: "The vendor directory denied this account’s access.",
    grpc.StatusCode.INVALID_ARGUMENT: "The vendor directory rejected the search.",
    grpc.StatusCode.RESOURCE_EXHAUSTED: "The vendor directory is busy. Try again shortly.",
}


def vendor_name_key(name):
    return " ".join(name.split()).casefold()


@lru_cache(maxsize=4)
def _stub(target, secure):
    channel = (grpc.secure_channel(target, grpc.ssl_channel_credentials())
               if secure else grpc.insecure_channel(target))
    return vendors_pb2_grpc.VendorDataServiceStub(channel)


def _directory_stub():
    value = os.getenv("VENDORS_GRPC_API_BASE_URL", "").strip() or DEFAULT_TARGET
    target, secure = client._endpoint(value, setting="VENDORS_GRPC_API_BASE_URL")
    return _stub(target, secure)


def _lookup_page(lookup, access_token, query, page, deadline, *, vendor_id=None):
    # Leaving government unset lets the directory pick the verified token's agency.
    request = (vendors_pb2.ListVendorsRequest(query=query, page=page, page_size=20)
               if vendor_id is None else vendors_pb2.GetVendorRecordsRequest(
                   vendor_id=vendor_id, page=page, page_size=100))
    metadata = (("authorization", f"Bearer {access_token}"),)
    for attempt in range(2):
        remaining = deadline - monotonic()
        if remaining <= 0:
            raise client.UsersServiceError("The vendor directory lookup timed out. Try again.", 504)
        try:
            return lookup(request, metadata=metadata, timeout=remaining)
        except grpc.RpcError as error:
            code = error.code()
            if code == grpc.StatusCode.UNAVAILABLE and attempt == 0:
                continue
            logger.warning("Vendor directory lookup failed with gRPC status %s", code.name)
            message = _LOOKUP_ERRORS.get(code, "The vendor directory is temporarily unavailable. Try again.")
            raise client.UsersServiceError(message, client._HTTP_STATUS.get(code, 503)) from error


def ranking_evidence(access_token, agency, names, descriptions):
    """Verify Hardware candidates and read history within one bounded deadline.

    Record amounts are transaction totals, never comparable unit prices.
    No watchlist data participates in this read or its ordering.
    """
    stub = _directory_stub()
    deadline = monotonic() + 12
    evidence = {}
    incomplete = False
    terms = {vendor_name_key(value) for value in descriptions if value.strip()}
    for name in dict.fromkeys(names):
        try:
            candidates = {}
            page = 1
            while True:
                result = _lookup_page(stub.ListVendors, access_token, name, page, deadline)
                if (result.agency_code != agency or result.page != page
                        or any(v.agency_code != agency for v in result.vendors)):
                    raise client.UsersServiceError("Vendor directory results could not be verified", 502)
                for vendor in result.vendors:
                    if vendor.vendor_id and vendor_name_key(vendor.vendor_name) == vendor_name_key(name):
                        candidates[vendor.vendor_id] = vendor
                if not result.has_next:
                    break
                if page >= 10:
                    raise client.UsersServiceError("Vendor search is incomplete", 502)
                page += 1
            if len(candidates) != 1:
                evidence[vendor_name_key(name)] = {"directoryStatus": "ambiguous" if candidates else "not_found"}
                continue
            vendor_id, = candidates
            count = 0
            page = 1
            while True:
                result = _lookup_page(stub.GetVendorRecords, access_token, "", page, deadline, vendor_id=vendor_id)
                if (result.agency_code != agency or result.page != page
                        or result.vendor.agency_code != agency or result.vendor.vendor_id != vendor_id
                        or vendor_name_key(result.vendor.vendor_name) != vendor_name_key(name)
                        or any(vendor_name_key(r.vendor_name) != vendor_name_key(name) for r in result.records)):
                    raise client.UsersServiceError("Vendor records could not be verified", 502)
                count += sum(1 for record in result.records if record.has_description
                             and any(term in vendor_name_key(record.description) for term in terms))
                if not result.has_next or page >= 5:
                    break
                page += 1
            evidence[vendor_name_key(name)] = {
                "directoryStatus": "verified", "vendorId": vendor_id,
                "relevantRecordCount": count, "historyComplete": not result.has_next,
            }
            incomplete |= result.has_next
        except client.UsersServiceError as error:
            if error.status_code in {401, 403}:
                raise
            incomplete = True
            evidence[vendor_name_key(name)] = {"directoryStatus": "unavailable"}
            if monotonic() >= deadline:
                break
    return evidence, incomplete


def save_vendor(access_token, agency, vendor_name):
    query = " ".join(vendor_name.split())
    name_key = vendor_name_key(query)
    lookup = _directory_stub().ListVendors
    deadline = monotonic() + 24
    vendor_ids = set()
    page = 1
    while True:
        result = _lookup_page(lookup, access_token, query, page, deadline)
        if (result.agency_code != agency or result.page != page
                or any(vendor.agency_code != agency for vendor in result.vendors)):
            raise client.UsersServiceError("Vendor directory results could not be verified", 502)
        vendor_ids.update(
            vendor.vendor_id for vendor in result.vendors
            if vendor.vendor_id and vendor_name_key(vendor.vendor_name) == name_key
        )
        if len(vendor_ids) > 1:
            raise client.UsersServiceError("More than one directory vendor matches this name", 409)
        if not result.has_next:
            break
        page += 1

    if not vendor_ids:
        raise client.UsersServiceError("This vendor was not found by name in your agency’s directory", 404)
    vendor_id, = vendor_ids
    saved = client.add_to_watchlist(access_token, vendor_id)
    if (saved.agency_code != agency or saved.vendor_id != vendor_id
            or vendor_name_key(saved.vendor_name) != name_key):
        raise client.UsersServiceError("The saved vendor could not be verified", 502)


def remove_saved_vendor(access_token, agency, vendor_name):
    name_key = vendor_name_key(vendor_name)
    items = client.list_watchlist(access_token, agency)
    vendor_ids = {
        item.vendor_id for item in items
        if item.vendor_id and vendor_name_key(item.vendor_name) == name_key
    }
    if len(vendor_ids) > 1:
        raise client.UsersServiceError("More than one saved vendor matches this name", 409)
    if vendor_ids:
        vendor_id, = vendor_ids
        try:
            client.remove_from_watchlist(access_token, vendor_id)
        except client.UsersServiceError as error:
            # Another request may have already removed the same entry.
            if error.status_code != 404:
                raise
