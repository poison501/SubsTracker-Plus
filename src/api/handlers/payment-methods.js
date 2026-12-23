import { parseJsonObject } from '../utils.js';
import { listAll } from '../../data/subscriptions.repo.js';
import {
  listPaymentMethods, savePaymentMethods, normalizePaymentMethod, isDuplicate, validateFundingLinks
} from '../../data/payment-methods.js';

function error(status, message) {
  return Response.json({ success: false, message }, { status });
}

export async function handlePaymentMethods(request, env, id) {
  const { method } = request;
  const methods = await listPaymentMethods(env);
  if (!id && method === 'GET') return Response.json(methods);
  const index = methods.findIndex(item => item.id === id);
  if (id && index < 0) return error(404, '支付方式不存在');

  if (id && method === 'DELETE') {
    if (methods.some(m => m.fundingMethodId === id)) {
      return error(409, '仍有其他支付方式关联此项，请先解除绑定');
    }
    const subscriptions = await listAll(env);
    if (subscriptions.some(s => s.paymentMethodId === id)) {
      return error(409, '仍有订阅使用此支付方式，请先更改关联的订阅');
    }
    methods.splice(index, 1);
    await savePaymentMethods(env, methods);
    return Response.json({ success: true });
  }

  if (method !== (id ? 'PUT' : 'POST')) return error(405, '不支持的操作');
  const parsed = await parseJsonObject(request);
  if (!parsed.ok) return error(400, '支付方式数据无效');
  let item;
  try {
    item = normalizePaymentMethod(parsed.data, id || crypto.randomUUID());
  } catch (err) {
    return error(400, err.message);
  }
  if (isDuplicate(methods, item)) return error(409, '该支付方式已存在');
  if (id) methods[index] = item;
  else methods.push(item);
  try {
    validateFundingLinks(methods);
  } catch (err) {
    return error(400, err.message);
  }
  await savePaymentMethods(env, methods);
  return Response.json(item, { status: id ? 200 : 201 });
}
