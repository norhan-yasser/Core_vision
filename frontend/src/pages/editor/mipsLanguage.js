// MIPS assembly syntax for CodeMirror 6 (StreamLanguage) + the palette-based editor theme.
import { StreamLanguage, HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'

const OPCODES = new Set([
  'add', 'addu', 'sub', 'subu', 'and', 'or', 'xor', 'nor', 'slt', 'sltu', 'sll', 'srl', 'sra', 'sllv', 'srlv',
  'addi', 'addiu', 'andi', 'ori', 'xori', 'lui', 'slti', 'sltiu',
  'lw', 'sw', 'lb', 'lbu', 'sb', 'lh', 'lhu', 'sh',
  'beq', 'bne', 'blez', 'bgtz', 'bltz', 'bgez',
  'j', 'jal', 'jr', 'jalr', 'nop', 'mult', 'multu', 'div', 'divu', 'mfhi', 'mflo', 'syscall',
])
const PSEUDO = new Set(['li', 'la', 'move', 'b', 'beqz', 'bnez', 'blt', 'bgt', 'ble', 'bge', 'not', 'neg', 'mul'])

export const mipsLanguage = StreamLanguage.define({
  name: 'mips',
  startState: () => ({ sawOpcode: false }),
  copyState: (s) => ({ ...s }),
  token(stream, state) {
    if (stream.sol()) state.sawOpcode = false
    if (stream.eatSpace()) return null
    const ch = stream.peek()
    if (ch === '#') {
      stream.skipToEnd()
      return 'comment'
    }
    if (ch === '"') {
      stream.next()
      while (!stream.eol()) {
        const c = stream.next()
        if (c === '\\') stream.next()
        else if (c === '"') break
      }
      return 'string'
    }
    if (stream.match(/^\.[A-Za-z_]+/)) return 'directive'
    if (stream.match(/^\$[A-Za-z0-9]+/)) return 'register'
    if (stream.match(/^-?0x[0-9a-fA-F]+/) || stream.match(/^-?\d+/)) return 'number'
    if (stream.match(/^[A-Za-z_][\w.]*(?=\s*:)/)) return 'labelDef'
    if (ch === ':') {
      stream.next()
      return 'punct'
    }
    if (stream.match(/^[A-Za-z_][\w.]*/)) {
      const word = stream.current().toLowerCase()
      if (!state.sawOpcode) {
        state.sawOpcode = true
        if (PSEUDO.has(word)) return 'pseudo'
        if (OPCODES.has(word)) return 'opcode'
        return null
      }
      return 'labelRef'
    }
    if (/[(),]/.test(ch)) {
      stream.next()
      return 'punct'
    }
    stream.next()
    return null
  },
  tokenTable: {
    opcode: t.keyword,
    pseudo: t.macroName,
    register: t.variableName,
    number: t.number,
    labelDef: t.labelName,
    labelRef: t.special(t.labelName),
    directive: t.meta,
    punct: t.punctuation,
    comment: t.lineComment,
    string: t.string,
  },
  languageData: { commentTokens: { line: '#' } },
})

export const SYNTAX = {
  opcode: 'var(--syntax-opcode)',
  pseudo: 'var(--syntax-pseudo)',
  register: 'var(--syntax-register)',
  number: 'var(--syntax-number)',
  label: 'var(--syntax-label)',
  labelRef: 'var(--syntax-label-ref)',
  directive: 'var(--syntax-directive)',
  comment: 'var(--syntax-comment)',
}

const mix = (name, pct) => `color-mix(in srgb, var(--color-${name}) ${pct}%, transparent)`

const highlight = HighlightStyle.define([
  { tag: t.keyword, color: SYNTAX.opcode, fontWeight: '600' },
  { tag: t.macroName, color: SYNTAX.pseudo, fontWeight: '600', fontStyle: 'italic' },
  { tag: t.variableName, color: SYNTAX.register },
  { tag: t.number, color: SYNTAX.number },
  { tag: t.labelName, color: SYNTAX.label, fontWeight: '700' },
  { tag: t.special(t.labelName), color: SYNTAX.labelRef, textDecoration: `underline dotted ${mix('accent', 55)}`, textUnderlineOffset: '3px' },
  { tag: t.meta, color: SYNTAX.directive },
  { tag: t.lineComment, color: SYNTAX.comment, fontStyle: 'italic' },
  { tag: t.punctuation, color: SYNTAX.comment },
  { tag: t.string, color: SYNTAX.number },
])

const squiggle = encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="6" height="3"><path d="m0 3 l2 -2 l1 0 l2 2 l1 0" stroke="#EF4444" fill="none" stroke-width="1.2"/></svg>`,
)
const errorDot = encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="11" fill="#EF4444"/></svg>`,
)

const rules = {
  '&': { backgroundColor: 'var(--color-deep)', color: 'var(--color-mint)', fontSize: '13px', height: '100%' },
  '.cm-scroller': { fontFamily: '"JetBrains Mono Variable", "JetBrains Mono", ui-monospace, monospace', lineHeight: '1.65' },
  '.cm-content': { caretColor: 'var(--color-mint)', padding: '10px 0' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--color-mint)', borderLeftWidth: '2px' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: `${mix('accent', 28)} !important`,
  },
  '.cm-activeLine': { backgroundColor: mix('pine', 55) },
  '.cm-gutters': { backgroundColor: 'var(--editor-gutter)', color: 'var(--color-fog)', border: 'none', borderRight: '1px solid var(--color-pine)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--color-pine)', color: 'var(--color-mint)' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 8px 0 12px' },
  '.cm-matchingBracket': { backgroundColor: mix('accent', 25), outline: 'none' },
  '.cv-hl-line': { backgroundColor: mix('highlight', 9), boxShadow: 'inset 2px 0 0 var(--color-highlight)' },
  '.cv-stage-gutter .cm-gutterElement': { display: 'flex', alignItems: 'center', justifyContent: 'flex-end', padding: '0 6px' },
  '.cv-stages': { display: 'inline-flex', gap: '3px' },
  '.cv-stage': {
    fontSize: '10px',
    fontWeight: '700',
    lineHeight: '15px',
    padding: '0 4px',
    borderRadius: '4px',
    color: 'var(--color-accent)',
    backgroundColor: mix('accent', 15),
    boxShadow: `inset 0 0 0 1px ${mix('accent', 45)}`,
  },
  '.cv-stage-spacer': { visibility: 'hidden' },
  '.cv-stage-flushed': {
    color: 'var(--color-wrong)',
    backgroundColor: mix('wrong', 15),
    boxShadow: `inset 0 0 0 1px ${mix('wrong', 50)}`,
    textDecoration: 'line-through',
  },
  '.cm-lintRange-error': { backgroundImage: `url("data:image/svg+xml,${squiggle}")`, backgroundColor: mix('wrong', 8) },
  '.cm-lint-marker-error': { content: `url("data:image/svg+xml,${errorDot}")` },
  '.cm-tooltip': { backgroundColor: 'var(--color-night)', border: '1px solid var(--color-moss)', borderRadius: '8px', color: 'var(--color-mint)' },
  '.cm-tooltip-lint': { padding: '2px 0' },
  '.cm-diagnostic': { padding: '4px 10px' },
  '.cm-diagnostic-error': { borderLeft: '3px solid var(--color-wrong)' },
}

const syntax = syntaxHighlighting(highlight)

export const editorThemes = {
  dark: [EditorView.theme(rules, { dark: true }), syntax],
  light: [EditorView.theme(rules, { dark: false }), syntax],
}
