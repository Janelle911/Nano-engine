/**
 * Input Mode System — doc lap voi Rete UI va engine.
 * Moi input cua node co mot state rieng: { mode, value, touched, op, fn, operands }
 * Mode chi duoc chon tu bang provider theo socket type.
 */
import Rete from "./vendor/rete.esm.js";

const SOCKETS = {};
for (const t of ["number", "boolean", "string", "vector2", "color", "gameobject", "execution", "array", "json", "any"]) {
  SOCKETS[t] = new Rete.Socket(t, t);
}
for (const t of Object.keys(SOCKETS)) {
  if (t !== "any") SOCKETS[t].compatible.push(SOCKETS.any);
}
SOCKETS.any.compatible.push(...Object.values(SOCKETS).filter((sk) => sk !== SOCKETS.any));
export function getSocket(type) {
  return SOCKETS[type] || SOCKETS.number;
}

export const TYPES = {
  number:    { defaultValue: 0,  color: "#6ea8ff" },
  boolean:   { defaultValue: false, color: "#ffc766" },
  string:    { defaultValue: "", color: "#7cf7c4" },
  vector2:   { defaultValue: { x: 0, y: 0 }, color: "#c792ea" },
  color:     { defaultValue: "#ffffff", color: "#ff8fa3" },
  gameobject:{ defaultValue: null, color: "#ffa94d" },
  array:     { defaultValue: [], color: "#7cf7c4" },
  json:      { defaultValue: {}, color: "#8b9ab5" },
  execution: { defaultValue: null, color: "#e8edf7" },
};
export const defaultValue = (type) => {
  const v = TYPES[type]?.defaultValue;
  return v && typeof v === "object" ? { ...v } : v;
};

/** Mode duoc phep cho tung socket type (execution chi noi day) */
export const PROVIDERS = {
  number: [
    { id: "inline",   label: "Inline Value", icon: "123", desc: "Nhap so truc tiep" },
    { id: "variable", label: "Variable",     icon: "var", desc: "Bien so da luu (Set Variable)" },
    { id: "math",     label: "Math",         icon: "fx",  desc: "Toan tu + 2 operands" },
    { id: "function", label: "Function",     icon: "ƒx",  desc: "Ham built-in mot bien" },
    { id: "property", label: "Property",     icon: "pt",  desc: "Thuoc tinh so cua object" },
  ],
  boolean: [
    { id: "inline",   label: "Inline Value", icon: "T/F", desc: "Chon true / false" },
    { id: "variable", label: "Variable",     icon: "var", desc: "Bien boolean da luu" },
    { id: "logic",    label: "Logic",        icon: "≠",   desc: "AND / OR / NOT / so sanh" },
  ],
  string: [
    { id: "inline",   label: "Inline Value", icon: "Ab",  desc: "Nhap text" },
    { id: "variable", label: "Variable",     icon: "var", desc: "Bien string da luu" },
  ],
  vector2: [
    { id: "inline",   label: "Inline Value", icon: "xy",  desc: "Cap toa do X/Y" },
  ],
  color: [
    { id: "inline",   label: "Inline Value", icon: "●",   desc: "Chon mau" },
  ],
  gameobject: [
    { id: "object",   label: "Object",       icon: "◎",   desc: "Self hoac tim theo ten" },
    { id: "variable", label: "Variable",     icon: "var", desc: "Bien GameObject da luu" },
  ],
  execution: [],
  array: [
    { id: "inline",   label: "Inline Value", icon: "[ ]", desc: "JSON array hoac phay" },
    { id: "variable", label: "Variable",     icon: "var", desc: "Bien array da luu" },
  ],
  json: [
    { id: "inline",   label: "Inline Value", icon: "{}",  desc: "JSON object" },
    { id: "variable", label: "Variable",     icon: "var", desc: "Bien json da luu" },
  ],
  any: [
    { id: "inline",   label: "Inline Value", icon: "123", desc: "Nhap so hoac chu" },
    { id: "variable", label: "Variable",     icon: "var", desc: "Bien bat ky kieu da luu" },
  ],
};
export const providerFor = (type) => PROVIDERS[type] || [];

export const MATH_OPS = [
  { id: "add",      label: "+ Add",      apply: (a, b) => a + b },
  { id: "subtract", label: "− Subtract", apply: (a, b) => a - b },
  { id: "multiply", label: "× Multiply", apply: (a, b) => a * b },
  { id: "divide",   label: "÷ Divide",   apply: (a, b) => (b === 0 ? 0 : a / b) },
  { id: "modulo",   label: "% Modulo",   apply: (a, b) => (b === 0 ? 0 : a % b) },
  { id: "power",    label: "^ Power",    apply: (a, b) => Math.pow(a, b) },
  { id: "min",      label: "Min",        apply: (a, b) => Math.min(a, b) },
  { id: "max",      label: "Max",        apply: (a, b) => Math.max(a, b) },
];
export const BUILTINS = {
  sqrt:     { label: "Sqrt",     apply: (v) => Math.sqrt(Math.max(0, v)) },
  absolute: { label: "Absolute", apply: (v) => Math.abs(v) },
  sin:      { label: "Sin",      apply: (v) => Math.sin(v) },
  cos:      { label: "Cos",      apply: (v) => Math.cos(v) },
  tan:      { label: "Tan",      apply: (v) => Math.tan(v) },
  floor:    { label: "Floor",    apply: (v) => Math.floor(v) },
  ceil:     { label: "Ceil",     apply: (v) => Math.ceil(v) },
  round:    { label: "Round",    apply: (v) => Math.round(v) },
};

/** Dam bao node co state cho mot input; tra ve state (tao neu chua co). */
export function ensureInputState(node, key, type = "number") {
  node.data.inputs = node.data.inputs || {};
  if (!node.data.inputs[key]) {
    node.data.inputs[key] = {
      mode: providerFor(type)[0]?.id || "inline",
      value: defaultValue(type),
      touched: false,
      op: "add",
      fn: "sqrt",
      operands: [{ value: "" }, { value: "" }],
      variable: { scope: "global", name: "" },
      logicOp: "and",
      objectRef: { kind: "self", name: "" },
      property: "x",
    };
  }
  return node.data.inputs[key];
}

export const modeIcon = (mode) => ({ inline: "123", math: "fx", function: "ƒx", variable: "var", logic: "≠", object: "◎", property: "pt" }[mode] || "123");

export const LOGIC_OPS = [
  { id: "and", label: "AND", kind: "bool" },
  { id: "or", label: "OR", kind: "bool" },
  { id: "not", label: "NOT", kind: "bool" },
  { id: "eq", label: "== Equal", kind: "cmp" },
  { id: "ne", label: "≠ Not Equal", kind: "cmp" },
  { id: "gt", label: "> Greater", kind: "cmp" },
  { id: "lt", label: "< Less", kind: "cmp" },
];

export const PROPERTIES = ["x", "y", "rotation", "scale", "z", "opacity"];
