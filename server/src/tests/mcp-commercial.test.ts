import assert from 'node:assert/strict';
import test from 'node:test';
import { COMMERCIAL_TOOLS, isCommercialTool, roleIndex, ROLE_NAMES } from '../mcp/commercial.js';

test('commercial MCP tools have unique names and valid required fields', () => {
  const names = COMMERCIAL_TOOLS.map((t) => t.name);
  assert.equal(new Set(names).size, names.length);
  for (const tool of COMMERCIAL_TOOLS) {
    assert.ok(tool.name.startsWith('commercial_'));
    assert.ok(tool.description.length > 10);
    const schema = tool.inputSchema as { properties: Record<string, unknown>; required?: string[] };
    for (const key of schema.required ?? []) assert.ok(key in schema.properties, `${tool.name}.${key}`);
    assert.ok(isCommercialTool(tool.name));
  }
  assert.equal(isCommercialTool('get_summary'), false);
});

test('roleIndex maps the five office roles in UI order', () => {
  assert.deepEqual(ROLE_NAMES.map(roleIndex), [0, 1, 2, 3, 4]);
  assert.throws(() => roleIndex('boss'));
});
