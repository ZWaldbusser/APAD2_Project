"""Authenticated directory history is separate from watchlist persistence."""
import os
import sys
from pathlib import Path
import unittest
from unittest.mock import Mock, patch

import grpc

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from users import vendor_directory as directory, vendors_pb2 as messages


class LookupFailure(grpc.RpcError):
    def code(self):
        return grpc.StatusCode.UNAVAILABLE


class VendorDirectoryTests(unittest.TestCase):
    def setUp(self):
        self.stub = Mock()
        self.stub_factory = self.enterContext(patch.object(directory, "_stub", return_value=self.stub))
        self.vendor = messages.Vendor(vendor_id="opaque", vendor_name="Supplier", agency_code="AUS")
        self.stub.ListVendors.return_value = messages.ListVendorsResponse(
            agency_code="AUS", page=1, vendors=[self.vendor],
        )
        self.stub.GetVendorRecords.return_value = messages.GetVendorRecordsResponse(
            agency_code="AUS", page=1, vendor=self.vendor, records=[
                messages.VendorRecord(vendor_name="Supplier", has_description=True,
                                      description="Desktop computers", has_amount=True, amount="99999999999999.99"),
                messages.VendorRecord(vendor_name="Supplier", has_description=True, description="Office chairs"),
            ],
        )

    def read(self):
        return directory.ranking_evidence("verified-token", "AUS", ["Supplier"], ["Desktop computers"])

    def test_ranking_uses_configured_vendors_api_endpoint(self):
        with patch.dict(os.environ, {
            "VENDORS_GRPC_API_BASE_URL": "https://vendors.example:7443/",
            "VENDORS_GRPC_TARGET": "https://obsolete.example",
        }):
            self.read()
        self.stub_factory.assert_called_once_with("vendors.example:7443", True)

    def test_watchlist_save_uses_same_endpoint_and_bearer_metadata(self):
        saved = Mock(vendor_id="opaque", vendor_name="Supplier", agency_code="AUS")
        with patch.dict(os.environ, {"VENDORS_GRPC_API_BASE_URL": "http://localhost:50051"}), patch.object(
            directory.client, "add_to_watchlist", return_value=saved,
        ) as save:
            directory.save_vendor("verified-token", "AUS", "Supplier")
        self.stub_factory.assert_called_once_with("localhost:50051", False)
        self.assertEqual(self.stub.ListVendors.call_args.kwargs["metadata"], (("authorization", "Bearer verified-token"),))
        save.assert_called_once_with("verified-token", "opaque")

    def test_reads_both_rpcs_with_verified_token_and_preserves_amount(self):
        evidence, incomplete = self.read()
        self.assertFalse(incomplete)
        self.assertEqual(evidence["supplier"], {
            "directoryStatus": "verified", "vendorId": "opaque", "relevantRecordCount": 1, "historyComplete": True,
        })
        self.assertEqual(self.stub.GetVendorRecords.return_value.records[0].amount, "99999999999999.99")
        for rpc in (self.stub.ListVendors, self.stub.GetVendorRecords):
            self.assertEqual(rpc.call_args.kwargs["metadata"], (("authorization", "Bearer verified-token"),))
            self.assertGreater(rpc.call_args.kwargs["timeout"], 0)
            self.assertLessEqual(rpc.call_args.kwargs["timeout"], 12)
            self.assertEqual(rpc.call_args.args[0].government, "")
        self.assertEqual(self.stub.GetVendorRecords.call_args.args[0].vendor_id, "opaque")

    def test_history_pagination_counts_only_comparable_descriptions(self):
        first = self.stub.GetVendorRecords.return_value
        first.has_next = True
        second = messages.GetVendorRecordsResponse(agency_code="AUS", page=2, vendor=self.vendor,
            records=[messages.VendorRecord(vendor_name="Supplier", has_description=True, description="Desktop computers")])
        self.stub.GetVendorRecords.side_effect = [first, second]
        evidence, incomplete = self.read()
        self.assertFalse(incomplete)
        self.assertEqual(evidence["supplier"]["relevantRecordCount"], 2)
        self.assertEqual([c.args[0].page for c in self.stub.GetVendorRecords.call_args_list], [1, 2])

    def test_rejects_foreign_agency_history(self):
        self.stub.GetVendorRecords.return_value.agency_code = "DAL"
        evidence, incomplete = self.read()
        self.assertTrue(incomplete)
        self.assertEqual(evidence["supplier"], {"directoryStatus": "unavailable"})

    def test_ambiguous_names_never_read_arbitrary_vendor_records(self):
        self.stub.ListVendors.return_value.vendors.add(vendor_id="other", vendor_name="Supplier", agency_code="AUS")
        evidence, incomplete = self.read()
        self.assertEqual(evidence["supplier"]["directoryStatus"], "ambiguous")
        self.stub.GetVendorRecords.assert_not_called()

    def test_service_failure_is_explicit_and_does_not_leak_raw_details(self):
        self.stub.ListVendors.side_effect = LookupFailure()
        evidence, incomplete = self.read()
        self.assertTrue(incomplete)
        self.assertEqual(evidence["supplier"], {"directoryStatus": "unavailable"})
