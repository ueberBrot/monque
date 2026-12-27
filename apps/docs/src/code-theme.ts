interface Palette {
  name: string;
  type: "dark" | "light";
  background: string;
  text: string;
  word: string;
  string: string;
  call: string;
  kind: string;
  comment: string;
  mark: string;
}

const theme = (palette: Palette) => ({
  name: palette.name,
  type: palette.type,
  colors: {
    "editor.background": palette.background,
    "editor.foreground": palette.text,
  },
  tokenColors: [
    {
      scope: ["comment", "punctuation.definition.comment"],
      settings: { foreground: palette.comment },
    },
    {
      scope: ["string", "constant.numeric", "constant.language", "constant.other", "string.regexp"],
      settings: { foreground: palette.string },
    },
    {
      scope: ["keyword", "storage", "variable.language", "entity.name.tag"],
      settings: { foreground: palette.word },
    },
    {
      scope: ["entity.name.function", "support.function", "meta.decorator"],
      settings: { foreground: palette.call },
    },
    {
      scope: ["entity.name.type", "support.type", "support.class", "entity.other.inherited-class"],
      settings: { foreground: palette.kind },
    },
    {
      scope: [
        "keyword.operator",
        "punctuation",
        "meta.brace",
        "punctuation.definition.string",
        "storage.type.function.arrow",
      ],
      settings: { foreground: palette.mark },
    },
  ],
});

export const codeThemes = [
  theme({
    name: "monque-dark",
    type: "dark",
    background: "#0b1512",
    text: "#e6efe9",
    word: "#3fe089",
    string: "#ffb75e",
    call: "#b9d6dd",
    kind: "#f3dd9d",
    comment: "#8ba297",
    mark: "#a9bab1",
  }),
  theme({
    name: "monque-light",
    type: "light",
    background: "#eef6f1",
    text: "#1b2a23",
    word: "#0d5f3c",
    string: "#8a4a00",
    call: "#17414f",
    kind: "#65500a",
    comment: "#566860",
    mark: "#4c5d54",
  }),
];
