import assert from 'node:assert/strict';
import test from 'node:test';
import { MEDUSA_PATH, OWNER_MEDUSA_PATH } from './medusa-admin.ts';

test('the admin reaches only the parts of Medusa it works with, the printers and their setup files included', () => {
  for (const path of ['printers', 'printers/', 'printers/warehouse/setup', 'labels/runs/lrun_01ABC/print/', 'labels/runs/lrun_01ABC/zpl', 'purchasing/orders', 'warehouse/pieces/unbox', 'reports/sales']) {
    assert.match(path, MEDUSA_PATH);
  }
  for (const path of ['giving/zeffy', 'users', 'api-keys', 'printers/../users', 'printers/%2e%2e/users', 'printersx', '/printers', 'printers//setup', '']) {
    assert.doesNotMatch(path, MEDUSA_PATH, path);
  }
});

test('where the register’s gifts go is the owner’s own route, and nothing else is', () => {
  assert.match('giving/zeffy', OWNER_MEDUSA_PATH);
  for (const path of ['giving', 'giving/zeffy/more', 'giving/../users', 'printers']) assert.doesNotMatch(path, OWNER_MEDUSA_PATH, path);
});
