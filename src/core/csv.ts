/**
 * 浏览器（Chrome / Edge）导出的密码 CSV 解析。
 * 导出列固定为 name,url,username,password,note；这里按表头名映射，不依赖列顺序。
 * 纯函数，不碰 storage / DOM，方便单测。
 */

export interface CsvCredential {
  /** name 列：通常是站点名，也可能就是账号名 */
  name: string;
  url: string;
  username: string;
  password: string;
  /** note 列，导入后写入「备注」 */
  note: string;
}

export interface ParsedCsv {
  items: CsvCredential[];
  /** 表头无法识别或缺少 url / username 的行数 */
  skipped: number;
}

const COLUMNS: Record<keyof CsvCredential, string[]> = {
  name: ['name', 'sitetitle', 'title', 'site', '名称', '站点'],
  url: ['url', 'website', 'loginurl', 'origin', 'address', '网址', '地址', '链接'],
  username: ['username', 'loginname', 'login', 'user', 'account', 'email', '账号', '用户名'],
  password: ['password', 'pass', 'pwd', '密码'],
  note: ['note', 'notes', 'comment', 'remark', 'remarks', '备注', '说明'],
};

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * RFC4180 风格解析：支持 `"a,b"`、`""` 转义、字段内换行、CRLF。
 * 末尾空行会被忽略。
 */
export function parseCsvRows(text: string): string[][] {
  const src = stripBom(text ?? '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      quoted = true;
      continue;
    }
    if (ch === ',') {
      row.push(field);
      field = '';
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      continue;
    }
    field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((c) => c.trim() !== ''));
}

function headerIndex(header: string[], key: keyof CsvCredential): number {
  const aliases = COLUMNS[key];
  return header.findIndex((h) => aliases.includes(h));
}

function normalizeHeader(cell: string): string {
  return cell.trim().toLowerCase().replace(/[\s_-]+/g, '');
}

function isHttpUrl(url: string): boolean {
  return /^https?:\/\/\S+$/i.test(url);
}

/**
 * 解析密码 CSV。url / username 至少要能取到，否则视为表头不对，返回空 items。
 * 密码允许为空（有些导出会留空），由上层决定是否覆盖旧密码。
 */
export function parsePasswordCsv(text: string): ParsedCsv {
  const rows = parseCsvRows(text);
  if (rows.length < 2) return { items: [], skipped: 0 };

  const header = rows[0]!.map(normalizeHeader);
  const index = {
    name: headerIndex(header, 'name'),
    url: headerIndex(header, 'url'),
    username: headerIndex(header, 'username'),
    password: headerIndex(header, 'password'),
    note: headerIndex(header, 'note'),
  };
  if (index.url < 0 || index.username < 0) return { items: [], skipped: rows.length - 1 };

  const items: CsvCredential[] = [];
  let skipped = 0;
  for (const cells of rows.slice(1)) {
    const pick = (i: number): string => (i >= 0 ? (cells[i] ?? '').trim() : '');
    const url = pick(index.url);
    const username = pick(index.username);
    if (!isHttpUrl(url) || !username) {
      skipped += 1;
      continue;
    }
    items.push({
      name: pick(index.name),
      url,
      username,
      password: pick(index.password),
      note: pick(index.note),
    });
  }
  return { items, skipped };
}
