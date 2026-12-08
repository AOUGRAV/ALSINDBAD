import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emailForLogin, normalizeOwnerPin, normalizeUsername } from '../supabase/functions/owner-account/login';
import { pinPassword } from '../supabase/functions/owner-account/pin-password';

test('username sign-in maps to the same private address used to create the account', () => {
  assert.equal(normalizeUsername(' Owner_2 '), 'owner_2');
  assert.equal(emailForLogin(' Owner_2 '), 'owner_2@alsindbad-login.invalid');
  assert.equal(emailForLogin(' person@example.net '), 'person@example.net');
  assert.equal(emailForLogin('owner 2'), null);
  assert.equal(normalizeUsername('owner@company.com'), null);
});

test('owner PINs preserve leading zeroes and accept both Arabic digit sets', () => {
  assert.equal(normalizeOwnerPin(' ٠١٢٣ '), '0123');
  assert.equal(normalizeOwnerPin('۰۴۲۹'), '0429');
  assert.equal(normalizeOwnerPin('01234'), null);
  assert.equal(normalizeOwnerPin('1a23'), null);
});

test('PIN credentials are deterministic for one account and differ across accounts', async () => {
  const secret = 'first test secret';
  const credential = await pinPassword('0123', secret);
  assert.match(credential, /^Pin1![a-f0-9]{64}$/);
  assert.equal(await pinPassword('0123', secret), credential);
  assert.notEqual(await pinPassword('7221', secret), credential);
  assert.notEqual(await pinPassword('0123', 'second test secret'), credential);
});
