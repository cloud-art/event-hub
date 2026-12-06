import assert from "node:assert/strict";
import { test } from "node:test";
import { personalState } from "../features/account-events/model/personal-state.ts";

const id = "726f4ea3-2422-4578-812c-cb5ea29ddd59";
const email = "ops/desk@example.org";
const hold = { id, status: "awaiting_payment", members: [{ name: "Коллега", email }] };
const history = [{ id, email, status: "canceled" }];

test("Только конкретная новая бронь содержит команду первой оплаты", () => {
  const startPayment = { key: "original", participants: [{ name: "Ольга", email, mode: "hall" }] };
  const other = "24ff0c54-ea12-493f-8761-d8e7491c6289";
  const value = personalState({
    holds: [
      { ...hold, startPayment },
      { id: other, status: "checking" },
    ],
  });
  assert.deepEqual(value.holds[0].startPayment, startPayment);
  assert.equal(value.holds[1].startPayment, undefined);
  assert.equal(personalState({ holds: [hold] }).holds[0].startPayment, undefined);
});

test("Адрес для отображения сохраняется в брони и истории", () => {
  const parsed = personalState({ holds: [hold], history });
  assert.equal(parsed.holds[0].members[0].email, email);
  assert.deepEqual(parsed.history, history);
});

test("Ошибка раздела не скрывает независимые персональные данные", () => {
  assert.equal(personalState({ holds: [hold], history: false }).holds[0].id, id);
  const parsed = personalState({ holds: false, history, cancellableOwnSeatId: id });
  assert.deepEqual(parsed.history, history);
  assert.equal(parsed.cancellableOwnSeatId, id);
});

test("Небезопасный адрес оплаты не разрешает переход и не скрывает бронь", () => {
  for (const paymentUrl of ["javascript:alert(1)", "https://user:pass@gateway.invalid", "/pay"]) {
    const parsed = personalState({ holds: [{ ...hold, paymentUrl }], history });
    assert.equal(parsed.holds[0].paymentUrl, undefined);
    assert.deepEqual(parsed.history, history);
  }
});
