import { describe, expect, test } from 'bun:test';
import { extractNamedTypes } from './signature';

describe('extractNamedTypes', () => {
	test('strips primitives and wrappers', () => {
		expect(extractNamedTypes('Promise<BuiltSessionEvents>')).toEqual([
			'BuiltSessionEvents',
		]);
		expect(extractNamedTypes('string')).toEqual([]);
		expect(extractNamedTypes('{ tabId: string }')).toEqual([]);
	});

	test('splits unions and keeps named types', () => {
		expect(extractNamedTypes('Foo | Bar | null')).toEqual(['Bar', 'Foo']);
	});

	test('drops inline objects but keeps sibling names', () => {
		expect(
			extractNamedTypes('Opts & { includeRaw?: boolean }'),
		).toEqual(['Opts']);
	});
});
