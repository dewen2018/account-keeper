import { describe, expect, it } from 'vitest';
import {
  cleanTitle,
  computeSiteKey,
  isHostEnabled,
  matchHostPattern,
  sanitizeUrl,
} from '../src/core/domain';

describe('computeSiteKey', () => {
  it('取 eTLD+1，子域归一', () => {
    expect(computeSiteKey('https://a.b.acme.com.cn/login')).toBe('acme.com.cn');
    expect(computeSiteKey('https://admin.example.com/#/login')).toBe('example.com');
  });

  it('IP 与 localhost 保留端口', () => {
    expect(computeSiteKey('http://192.168.1.10:8080/login')).toBe('192.168.1.10:8080');
    expect(computeSiteKey('http://localhost:5173/')).toBe('localhost:5173');
  });

  it('非法地址返回空串', () => {
    expect(computeSiteKey('not a url')).toBe('');
  });
});

describe('cleanTitle', () => {
  it('剥离登录类噪声词与分隔符', () => {
    expect(cleanTitle('艾克米数据平台 - 登录')).toBe('艾克米数据平台');
    expect(cleanTitle('Login | Acme BI')).toBe('Acme BI');
    expect(cleanTitle('欢迎使用 北辰报表')).toBe('北辰报表');
  });

  it('过短或为空回落到 siteKey', () => {
    expect(cleanTitle('登录', 'acme.com')).toBe('acme.com');
    expect(cleanTitle('', 'acme.com')).toBe('acme.com');
  });

  it('超长截断到 60 字', () => {
    expect(cleanTitle('x'.repeat(90)).length).toBe(60);
  });
});

describe('sanitizeUrl', () => {
  it('剔除凭据类 query 与 hash token', () => {
    expect(sanitizeUrl('https://acme.com/login?token=abc&next=/home')).toBe(
      'https://acme.com/login?next=%2Fhome',
    );
    expect(sanitizeUrl('https://acme.com/#access_token=xyz')).toBe('https://acme.com/');
  });

  it('非 http(s) 返回空串', () => {
    expect(sanitizeUrl('chrome://extensions')).toBe('');
  });
});

describe('域名白名单', () => {
  it('精确域名包含子域', () => {
    expect(matchHostPattern('saas.example.com', 'example.com')).toBe(true);
    expect(matchHostPattern('a.b.example.com', '*.example.com')).toBe(true);
    expect(matchHostPattern('example.org', 'example.com')).toBe(false);
  });

  it('IP:端口需精确匹配', () => {
    expect(matchHostPattern('192.168.1.10:8080', '192.168.1.10:8080')).toBe(true);
    expect(matchHostPattern('192.168.1.10:9090', '192.168.1.10:8080')).toBe(false);
  });

  it('空列表 = 全部禁用', () => {
    expect(isHostEnabled('acme.com', [])).toBe(false);
    expect(isHostEnabled('acme.com', ['acme.com'])).toBe(true);
  });
});
