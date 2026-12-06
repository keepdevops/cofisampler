// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sampleInput, looksLikeCode, willRepair, GREETING, pickTypeInput } from './type-sample.mjs';
import { recordsFrom } from '../../data/knowledge/records.mjs';
import { index } from '../../data/knowledge/retrieve.mjs';

test('a prompt textarea outranks a search box on the same screen', () => {
  const picked = pickTypeInput([
    { selector: '#filter', tag: 'input', disabled: false },
    { selector: '#prompt', tag: 'textarea', disabled: false, placeholder: 'Write a prompt' },
  ]);
  assert.equal(picked.selector, '#prompt');
});

test('a prompt field outranks a search field that shares its class', () => {
  // Same class, search first in the DOM: without type/placeholder scoring the
  // type beat films the filter and never the composer.
  const picked = pickTypeInput([
    {
      selector: 'input.field',
      tag: 'input',
      type: 'search',
      disabled: false,
      placeholder: 'Search…',
    },
    {
      selector: 'input.field.composer',
      tag: 'input',
      disabled: false,
      placeholder: 'Message…',
    },
  ]);
  assert.equal(picked.selector, 'input.field.composer');
});

test('an aria-label of Search is a filter, even without type=search', () => {
  const picked = pickTypeInput([
    { selector: 'input.field', tag: 'input', disabled: false, ariaLabel: 'Search' },
    { selector: 'textarea.field', tag: 'textarea', disabled: false, placeholder: 'Message' },
  ]);
  assert.equal(picked.selector, 'textarea.field');
});

test('a search placeholder loses even when the other field is not prompt-named', () => {
  // The sibling's hint can be "Ask a question" with none of prompt/message/
  // composer in it. SEARCHISH on the filter is what decides.
  const picked = pickTypeInput([
    { selector: 'input.a', tag: 'input', disabled: false, placeholder: 'Search…', type: 'search' },
    { selector: 'input.b', tag: 'input', disabled: false, placeholder: 'Ask a question' },
  ]);
  assert.equal(picked.selector, 'input.b');
});

test('a search box still gets the greeting', () => {
  const input = { selector: '#q', tag: 'input', text: '' };
  assert.equal(looksLikeCode(input), false);
  assert.equal(sampleInput(input), GREETING);
});

test('the placeholder is a hint, not what to type', () => {
  const input = {
    selector: 'input.field',
    tag: 'input',
    text: 'Message…',
    placeholder: 'Message…',
  };
  assert.equal(sampleInput(input), GREETING);
});

test('a CodeMirror holding PlantUML is not filled with a greeting', () => {
  const input = {
    selector: 'div.cm-content',
    tag: 'div',
    text: '@startuml\nA -> B\n@enduml',
  };
  assert.equal(looksLikeCode(input), true);
  const typed = sampleInput(input);
  assert.match(typed, /@startuml/);
  assert.match(typed, /A -> B/);
  assert.equal(typed.includes(GREETING), false);
});

test('a Fix button earns a broken snippet, so the press has something to do', () => {
  // Valid code makes Fix look inert — the explorer pressed it, the page did
  // not change, and the planner then skipped the one button the video exists
  // to show. The sample has to be wrong on purpose, AND it has to come from
  // the field: inventing PlantUML in an engine that "knows nothing app-specific"
  // is how a Python editor would get a sequence diagram.
  const input = {
    selector: 'div.cm-content',
    tag: 'div',
    text: '@startuml\nA -> B\n@enduml',
  };
  const typed = sampleInput(input, { repair: true });
  assert.equal(/@startuml/.test(typed), false, 'a wrapped document is already valid');
  assert.match(typed, /A -> B/);
});

test('whatever language is in the editor is what gets typed', () => {
  // The engine does not keep a catalogue of languages. A Python file, a JSON
  // blob and a mermaid graph all take the same path: a short excerpt of what
  // is already there.
  const py = sampleInput({
    selector: 'textarea',
    tag: 'textarea',
    text: 'def main():\n    print("ok")\n    return 0\n',
  });
  assert.match(py, /def main/);
  assert.equal(/@startuml|graph TD/.test(py), false);

  const json = sampleInput({
    selector: 'div.cm-content',
    tag: 'div',
    text: '{\n  "ok": true\n}\n',
  });
  assert.match(json, /"ok"/);

  const mermaid = sampleInput({
    selector: 'div.cm-content',
    tag: 'div',
    text: 'graph TD\n  X --> Y',
  });
  assert.match(mermaid, /graph TD/);
});

test('willRepair looks past a star or a wrench on the label', () => {
  assert.equal(willRepair([{ text: 'Fix ✦' }]), true);
  assert.equal(willRepair([{ text: 'Generate ✦' }]), false);
  assert.equal(willRepair([]), false);
  // A tab named "Fix / Convert" is a place, not a repair control.
  assert.equal(willRepair([{ text: 'Fix / Convert' }]), false);
});

test('a field that is only a wrapper still types something broken', () => {
  const typed = sampleInput(
    { selector: 'div.cm-content', tag: 'div', text: '@startuml' },
    { repair: true },
  );
  assert.equal(/@startuml/.test(typed), false);
  assert.match(typed, /startuml/);
});

test('a remembered sample does not fill a search filter', () => {
  const knowledge = index(recordsFrom({
    app: 'x',
    samples: {
      'type:input.field': {
        kind: 'type', selector: 'input.field',
        text: 'john',
      },
    },
  }));
  const typed = sampleInput(
    { selector: 'input.field', tag: 'input', text: '', placeholder: 'Search…', type: 'search' },
    { knowledge },
  );
  assert.equal(typed, GREETING);
  assert.equal(typed.includes('john'), false);
});

test('a remembered sample still fills an empty prompt', () => {
  const knowledge = index(recordsFrom({
    app: 'x',
    samples: {
      'type:input.field': {
        kind: 'type', selector: 'input.field',
        text: 'Ship the report by Friday',
      },
    },
  }));
  const typed = sampleInput(
    { selector: 'input.field', tag: 'input', text: '', placeholder: 'Message…' },
    { knowledge },
  );
  assert.match(typed, /Ship the report/);
});

test('a retrieved sample is what gets typed when the field is empty', () => {
  // That is why the RAG exists: the last tour of THIS app saw Python in the
  // editor, so the next one types Python into an empty field. Core does not
  // keep a language catalogue.
  const knowledge = index(recordsFrom({
    app: 'x',
    samples: {
      'type:div.cm-content': {
        kind: 'type', selector: 'div.cm-content',
        text: 'def main():\n    pass\n',
      },
    },
  }));
  const typed = sampleInput(
    { selector: 'div.cm-content', tag: 'div', text: '' },
    { knowledge },
  );
  assert.match(typed, /def main/);
});

test('a live code document wins over a prompt sitting in the store', () => {
  // "Generate a sequence diagram" (27 chars) replacing 149 of PlantUML is how
  // Graph connect lost its ports. The field already holds the document.
  const knowledge = index(recordsFrom({
    app: 'x',
    samples: {
      'type:div.cm-content': {
        kind: 'type', selector: 'div.cm-content',
        text: 'Generate a sequence diagram',
      },
    },
  }));
  const typed = sampleInput(
    { selector: 'div.cm-content', tag: 'div', text: '@startuml\nUser -> App\n@enduml' },
    { knowledge },
  );
  assert.match(typed, /@startuml/);
  assert.match(typed, /User -> App/);
  assert.equal(/Generate a sequence diagram/.test(typed), false);
});
