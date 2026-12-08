import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emailForLogin, normalizeUsername } from '../supabase/functions/owner-account/login';

test('username sign-in maps to the same private address used to create the account', () => {
  assert.equal(normalizeUsername(' Owner_2 '), 'owner_2');
  assert.equal(emailForLogin(' Owner_2 '), 'owner_2@alsindbad-login.invalid');
  assert.equal(emailForLogin(' person@example.net '), 'person@example.net');
  assert.equal(emailForLogin('owner 2'), null);
  assert.equal(normalizeUsername('owner@company.com'), null);
});
