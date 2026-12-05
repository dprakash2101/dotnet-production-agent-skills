import { emitKeypressEvents } from "node:readline";
import process from "node:process";

export interface Choice<T> {
  value: T;
  label: string;
  hint?: string;
}

export class WizardCancelled extends Error {
  constructor() {
    super("installation cancelled");
  }
}

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code: string) => (text: string): string => (color ? `\x1b[${code}m${text}\x1b[0m` : text);
export const style = {
  bold: paint("1"),
  dim: paint("2"),
  cyan: paint("36"),
  green: paint("32"),
  yellow: paint("33"),
  gray: paint("90"),
};

const BAR = style.gray("│");

export function intro(title: string): void {
  console.log(`\n${style.gray("┌")}  ${style.bold(title)}\n${BAR}`);
}

export function note(lines: readonly string[]): void {
  for (const line of lines) console.log(`${BAR}  ${style.dim(line)}`);
  console.log(BAR);
}

export function outro(message: string): void {
  console.log(`${style.gray("└")}  ${message}\n`);
}

/**
 * Render a keyboard-driven list. `multiple` allows toggling with space; otherwise enter picks the highlighted item.
 * Resolves with the chosen values, or rejects with WizardCancelled on Ctrl+C / Esc.
 */
export function ask<T>(
  title: string,
  choices: readonly Choice<T>[],
  options: { multiple?: boolean; initial?: readonly number[] } = {},
): Promise<T[]> {
  const multiple = options.multiple ?? false;
  const selected = new Set<number>(options.initial ?? (multiple ? [] : [0]));
  let cursor = multiple ? 0 : [...selected][0] ?? 0;
  let warning = "";
  let drawn = 0;

  const render = (final = false): string[] => {
    const lines = [`${style.cyan("◆")}  ${style.bold(title)}`];
    choices.forEach((choice, index) => {
      const active = index === cursor;
      const on = selected.has(index);
      const mark = multiple ? (on ? style.green("◼") : style.gray("◻")) : on || (active && !final) ? style.green("●") : style.gray("○");
      const label = active ? style.cyan(choice.label) : choice.label;
      const hint = choice.hint ? `  ${style.gray(choice.hint)}` : "";
      lines.push(`${BAR}  ${mark} ${label}${hint}`);
    });
    const help = multiple ? "↑/↓ move · space select · a toggle all · enter confirm" : "↑/↓ move · enter confirm";
    lines.push(`${BAR}  ${warning ? style.yellow(warning) : style.gray(help)}`);
    return lines;
  };

  const paintFrame = (lines: string[]): void => {
    if (drawn) process.stdout.write(`\x1b[${drawn}A\x1b[J`);
    process.stdout.write(`${lines.join("\n")}\n`);
    drawn = lines.length;
  };

  return new Promise<T[]>((resolve, reject) => {
    const input = process.stdin;
    emitKeypressEvents(input);
    input.setRawMode(true);
    input.resume();
    process.stdout.write("\x1b[?25l");
    paintFrame(render());

    const finish = (result: T[] | Error): void => {
      input.off("keypress", onKey);
      input.setRawMode(false);
      input.pause();
      process.stdout.write("\x1b[?25h");
      if (result instanceof Error) {
        process.stdout.write(`\x1b[${drawn}A\x1b[J`);
        reject(result);
        return;
      }
      const summary = choices.filter((_, index) => selected.has(index)).map((choice) => choice.label).join(", ");
      process.stdout.write(`\x1b[${drawn}A\x1b[J`);
      console.log(`${style.green("◇")}  ${title}\n${BAR}  ${style.dim(summary)}\n${BAR}`);
      resolve(result);
    };

    const onKey = (_text: string | undefined, key: { name?: string; ctrl?: boolean } | undefined): void => {
      if (!key) return;
      if ((key.ctrl && key.name === "c") || key.name === "escape") return finish(new WizardCancelled());
      if (key.name === "up" || key.name === "k") cursor = (cursor + choices.length - 1) % choices.length;
      else if (key.name === "down" || key.name === "j") cursor = (cursor + 1) % choices.length;
      else if (multiple && key.name === "space") {
        if (!selected.delete(cursor)) selected.add(cursor);
        warning = "";
      } else if (multiple && key.name === "a") {
        if (selected.size === choices.length) selected.clear();
        else choices.forEach((_, index) => selected.add(index));
        warning = "";
      } else if (key.name === "return") {
        if (!multiple) {
          selected.clear();
          selected.add(cursor);
        }
        if (selected.size === 0) warning = "Select at least one option (space)";
        else return finish(choices.filter((_, index) => selected.has(index)).map((choice) => choice.value));
      }
      paintFrame(render());
    };
    input.on("keypress", onKey);
  });
}
