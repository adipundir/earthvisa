import assert from "node:assert/strict";
import { test } from "node:test";
import { rateLimitKey } from "../src/lib/client-ip";

test("rateLimitKey: IPv4 as is, IPv6 by /64, IPv4-mapped as IPv4", () => {
  const cases: [string, string][] = [
    ["203.0.113.7", "203.0.113.7"],
    ["unknown", "unknown"],
    ["2001:db8:1:2:3:4:5:6", "2001:db8:1:2::/64"],
    ["2001:db8:1:2::1", "2001:db8:1:2::/64"],
    ["2001:DB8:0001:0002:ffff::", "2001:db8:1:2::/64"],
    ["2001:db8::", "2001:db8:0:0::/64"],
    ["::1", "0:0:0:0::/64"],
    ["::ffff:203.0.113.7", "203.0.113.7"],
    ["64:ff9b::203.0.113.7", "64:ff9b:0:0::/64"],
    ["fe80::1%en0", "fe80:0:0:0::/64"],
  ];
  for (const [ip, key] of cases) assert.equal(rateLimitKey(ip), key, ip);
  // Two hosts in one /64 share a bucket; neighbouring /64s do not.
  assert.equal(rateLimitKey("2001:db8:1:2::a"), rateLimitKey("2001:db8:1:2:ffff::b"));
  assert.notEqual(rateLimitKey("2001:db8:1:2::a"), rateLimitKey("2001:db8:1:3::a"));
});
