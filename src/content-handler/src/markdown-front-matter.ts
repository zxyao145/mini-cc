import { isMap, isScalar, isSeq, parseDocument } from 'yaml';

export interface MarkdownDocument {
  body: string;
  title?: string;
  author?: string;
  summary?: string;
  createdAt?: string;
  tagNames?: string[];
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim() || undefined : undefined;
}

function creationTime(value: string | undefined): string | undefined {
  const parts = /^(\d{4}-\d{2}-\d{2})(?:[T ]((?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(value ?? '');
  if (!parts) return undefined;

  const [, day, time = '00:00:00', offset = ''] = parts;
  // Check the calendar date before Date can roll invalid days into the next month.
  const calendar = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== day) return undefined;

  // A missing offset uses the browser's local time zone, including for date-only fields.
  const date = new Date(`${day}T${time}${offset}`);
  if (Number.isNaN(date.getTime())) return undefined;
  const timestamp = date.toISOString();
  return timestamp.length === 24 && !timestamp.startsWith('0000') ? timestamp : undefined;
}

export function readMarkdownFrontMatter(source: string): MarkdownDocument {
  const markdown = source.replace(/^\uFEFF/, '');
  const opening = /^---[ \t]*\r?\n/.exec(markdown);
  if (!opening) return { body: markdown };

  const afterOpening = markdown.slice(opening[0].length);
  const closing = /^---[ \t]*(?:\r?\n|$)/m.exec(afterOpening);
  if (!closing) return { body: markdown };

  const yaml = parseDocument(afterOpening.slice(0, closing.index), { schema: 'core' });
  const body = afterOpening.slice(closing.index + closing[0].length);
  const fields = yaml.contents;
  if (!isMap(fields)) return { body: fields === null && yaml.errors.length === 0 ? body : markdown };
  if (yaml.errors.length) throw new Error('Invalid YAML front matter. Check the metadata at the start of the file.');

  const tags = fields.get('tags', true);
  const tagNames = isSeq(tags)
    ? tags.items.map(item => isScalar(item) ? text(item.value) : undefined)
      .filter((name): name is string => name !== undefined && name.length <= 100)
    : [];

  return {
    body,
    title: text(fields.get('title')) ?? text(fields.get('name')),
    author: text(fields.get('author')),
    summary: text(fields.get('summary')) ?? text(fields.get('description')) ?? text(fields.get('excerpt')),
    createdAt: creationTime(text(fields.get('created'))) ?? creationTime(text(fields.get('date'))),
    tagNames: tagNames.length ? [...new Set(tagNames)] : undefined,
  };
}
