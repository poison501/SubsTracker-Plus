import { savePaymentMethods } from '../src/data/payment-methods.js';

export const requiredFields = {
  amount: 10, startDate: '2026-01-01', customType: '流媒体', category: '自动',
  paymentMethodId: '10aa1234-0000-4000-9000-000000000001'
};

export async function seedPaymentMethod(env) {
  await savePaymentMethods(env, [{
    id: requiredFields.paymentMethodId, type: 'card', bank: '测试银行', last4: '0123', expiry: '2030-01'
  }]);
}
