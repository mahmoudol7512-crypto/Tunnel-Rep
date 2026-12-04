import test from 'node:test';
import assert from 'node:assert/strict';
import { expandIpv6, ipv4Host, ipv4InCidr, ipv4Network, ipv6Base, ipv6Host, ipv6InCidr } from '../ip.js';

test('ipv4Network extracts the /24 base', () => {
  assert.deepEqual(ipv4Network('10.8.0.1/24'), [10, 8, 0]);
  assert.deepEqual(ipv4Network('192.168.7.1'), [192, 168, 7]);
  assert.equal(ipv4Network('not-an-ip'), null);
});

test('ipv4Host and ipv4InCidr', () => {
  assert.equal(ipv4Host([10, 8, 0], 42), '10.8.0.42');
  assert.equal(ipv4InCidr('10.8.0.42', '10.8.0.1/24'), true);
  assert.equal(ipv4InCidr('10.9.0.42', '10.8.0.1/24'), false);
});

test('ipv6Base compresses the network prefix', () => {
  assert.equal(ipv6Base('fd00:8::1/64'), 'fd00:8::');
  assert.equal(ipv6Base('2001:db8:1:2::1/64'), '2001:db8:1:2::');
  assert.equal(ipv6Base('10.8.0.1'), null);
});

test('ipv6Host appends the host number', () => {
  assert.equal(ipv6Host('fd00:8::', 2), 'fd00:8::2');
  assert.equal(ipv6Host('fd00:8::', 255), 'fd00:8::ff');
});

test('ipv6InCidr compares the first four hextets', () => {
  assert.equal(ipv6InCidr('fd00:8::2', 'fd00:8::1/64'), true);
  assert.equal(ipv6InCidr('fd00:9::2', 'fd00:8::1/64'), false);
});

test('expandIpv6 fills zero groups', () => {
  assert.deepEqual(expandIpv6('fd00:8::1'), ['fd00', '8', '0', '0', '0', '0', '0', '1']);
  assert.equal(expandIpv6('::1').length, 8);
});
