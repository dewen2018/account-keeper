// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseCsvRows, parsePasswordCsv } from '../src/core/csv';

describe('parseCsvRows', () => {
  it('处理 BOM 与 CRLF', () => {
    const rows = parseCsvRows('\uFEFFa,b\r\n1,2\r\n');
    expect(rows).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('引号内逗号、换行与 "" 转义', () => {
    const rows = parseCsvRows('a,"x,y"\r\nb,"line1\nline2"\r\nc,"say ""hi"""');
    expect(rows[0]).toEqual(['a', 'x,y']);
    expect(rows[1]).toEqual(['b', 'line1\nline2']);
    expect(rows[2]).toEqual(['c', 'say "hi"']);
  });
});

describe('parsePasswordCsv', () => {
  it('解析 Edge 导出格式，note 原文保留', () => {
    const text = [
      'name,url,username,password,note',
      'aicms.example.com,https://aicms.example.com/login,13800000001,DemoPwd#1,张三',
      'aicms.example.com,https://aicms.example.com/login,13800000002,DemoPwd#2,李四',
    ].join('\r\n');
    const { items, skipped } = parsePasswordCsv(text);
    expect(skipped).toBe(0);
    expect(items).toHaveLength(2);
    expect(items[0]).toEqual({
      name: 'aicms.example.com',
      url: 'https://aicms.example.com/login',
      username: '13800000001',
      password: 'DemoPwd#1',
      note: '张三',
    });
  });

  it('按表头名匹配，列顺序无关', () => {
    const text = 'Note,Password,Username,URL\n备注A,pwd,zhangsan,https://a.example.com/login';
    const { items } = parsePasswordCsv(text);
    expect(items[0]!.note).toBe('备注A');
    expect(items[0]!.username).toBe('zhangsan');
    expect(items[0]!.url).toBe('https://a.example.com/login');
  });

  it('跳过非法地址与空账号', () => {
    const text = [
      'name,url,username,password,note',
      'a,not-a-url,u1,p1,',
      'b,https://b.example.com,,p2,',
      'c,https://c.example.com,u3,,',
    ].join('\n');
    const { items, skipped } = parsePasswordCsv(text);
    expect(items).toHaveLength(1);
    expect(items[0]!.username).toBe('u3');
    expect(skipped).toBe(2);
  });

  it('表头不可识别时返回空', () => {
    expect(parsePasswordCsv('foo,bar\n1,2').items).toHaveLength(0);
    expect(parsePasswordCsv('').items).toHaveLength(0);
  });
});
