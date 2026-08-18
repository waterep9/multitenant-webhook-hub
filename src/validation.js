'use strict';

const dns = require('node:dns').promises;
const net = require('node:net');

function isPrivateIp(address) {
  if (net.isIPv4(address)) {
    const parts = address.split('.').map(Number);
    return parts[0] === 10
      || parts[0] === 127
      || (parts[0] === 169 && parts[1] === 254)
      || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
      || (parts[0] === 192 && parts[1] === 168)
      || parts[0] === 0;
  }
  if (net.isIPv6(address)) {
    const normalized = address.toLowerCase();
    return normalized === '::1'
      || normalized.startsWith('fc')
      || normalized.startsWith('fd')
      || normalized.startsWith('fe80:');
  }
  return true;
}

async function validateTargetUrl(value, options = {}) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('目标地址必须是合法 URL');
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('目标地址只支持 http 或 https');
  }
  if (url.username || url.password) {
    throw new Error('目标地址不能包含用户名或密码');
  }
  if (options.allowPrivateTargets) return url.toString();

  const addresses = await dns.lookup(url.hostname, { all: true, verbatim: true });
  if (addresses.length === 0 || addresses.some((item) => isPrivateIp(item.address))) {
    throw new Error('目标地址解析到私有或保留网络，已拒绝');
  }
  return url.toString();
}

function requireObject(value, fieldName = '请求体') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${fieldName}必须是对象`);
  }
  return value;
}

function requireString(value, fieldName, maxLength = 256) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${fieldName}不能为空`);
  }
  const result = value.trim();
  if (result.length > maxLength) throw new Error(`${fieldName}长度不能超过 ${maxLength}`);
  return result;
}

module.exports = { isPrivateIp, validateTargetUrl, requireObject, requireString };
