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
 * Indices confirmed when the user presses enter. In a multi-select list with nothing ticked, enter picks the
 * highlighted row, so "move to Claude Code, press enter" installs only Claude Code.
 */
export function resolveSelection(selected: ReadonlySet<number>, cursor: number, multiple: boolean): number[] {
  if (!multiple || selected.size === 0) return [cursor];
  return [...selected].sort((a, b) => a - b);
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
    const help = multiple
      ? "↑/↓ move · space tick several · a toggle all · enter confirm (highlighted one if none ticked)"
      : "↑/↓ move · enter confirm";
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
        const picked = resolveSelection(selected, cursor, multiple);
        selected.clear();
        picked.forEach((index) => selected.add(index));
        return finish(picked.map((index) => choices[index]!.value));
      }
      paintFrame(render());
    };
    input.on("keypress", onKey);
  });
}

// ---------------------------------------------------------------------------
// Animated presentation: banner, spinner, and summary box.
// Animation only runs on an interactive color terminal outside CI.
// ---------------------------------------------------------------------------

const animated = (): boolean =>
  Boolean(process.stdout.isTTY) && !process.env.NO_COLOR && !process.env.CI && !process.env.NO_ANIMATION;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** 256-colour green ramp, dark to bright, used for the logo gradient. */
const GREENS = [22, 28, 34, 35, 41, 42, 48];
const green256 = (code: number, text: string): string => (color ? `\x1b[38;5;${code}m${text}\x1b[0m` : text);

const LOGO = [
  "██████╗  ██████╗ ████████╗███╗   ██╗███████╗████████╗",
  "██╔══██╗██╔═══██╗╚══██╔══╝████╗  ██║██╔════╝╚══██╔══╝",
  "██║  ██║██║   ██║   ██║   ██╔██╗ ██║█████╗     ██║   ",
  "██║  ██║██║   ██║   ██║   ██║╚██╗██║██╔══╝     ██║   ",
  "██████╔╝╚██████╔╝   ██║   ██║ ╚████║███████╗   ██║   ",
  "╚═════╝  ╚═════╝    ╚═╝   ╚═╝  ╚═══╝╚══════╝   ╚═╝   ",
];

/** Paint one logo row, with a horizontal green gradient; `upTo` limits how many columns are visible. */
function logoRow(row: string, rowIndex: number, upTo: number): string {
  const width = row.length;
  let out = "";
  for (let column = 0; column < Math.min(upTo, width); column += 1) {
    const char = row[column]!;
    if (char === " ") {
      out += char;
      continue;
    }
    const position = (column / width + rowIndex * 0.04) * (GREENS.length - 1);
    out += green256(GREENS[Math.min(GREENS.length - 1, Math.round(position))]!, char);
  }
  return out;
}

/** Print the logo with a left-to-right reveal, then a tagline. Static when not animated. */
export async function banner(version: string): Promise<void> {
  const tagline = `${style.bold("Production agent skills for .NET")} ${style.gray(`v${version}`)}`;
  if (!animated()) {
    console.log(`\n${LOGO.map((row, index) => logoRow(row, index, row.length)).join("\n")}\n  ${tagline}\n`);
    return;
  }
  const width = LOGO[0]!.length;
  const step = 4;
  process.stdout.write("\x1b[?25l\n");
  try {
    for (let reveal = 0; reveal <= width + step; reveal += step) {
      const frame = LOGO.map((row, index) => logoRow(row, index, reveal)).join("\n");
      process.stdout.write(`${frame}\n`);
      if (reveal < width) {
        await sleep(14);
        process.stdout.write(`\x1b[${LOGO.length}A`);
      }
    }
    const text = "Production agent skills for .NET";
    process.stdout.write("  ");
    for (const char of text) {
      process.stdout.write(style.bold(char));
      await sleep(12);
    }
    process.stdout.write(` ${style.gray(`v${version}`)}\n\n`);
  } finally {
    process.stdout.write("\x1b[?25h");
  }
}

export interface Spinner {
  /** Change the text shown next to the spinner. */
  update(text: string): void;
  /** Stop and replace the spinner with a final line. */
  stop(finalText: string, ok?: boolean): void;
}

const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

/** Show a braille spinner on the wizard rail. Falls back to plain lines when not animated. */
export function spinner(text: string): Spinner {
  let label = text;
  if (!animated()) {
    console.log(`${BAR}  ${label}`);
    return {
      update: (next) => {
        label = next;
      },
      stop: (finalText, ok = true) => console.log(`${ok ? style.green("◇") : style.yellow("▲")}  ${finalText}`),
    };
  }
  let frame = 0;
  process.stdout.write("\x1b[?25l");
  const draw = (): void => {
    process.stdout.write(`\r\x1b[K${style.cyan(FRAMES[frame++ % FRAMES.length]!)}  ${label}`);
  };
  draw();
  const timer = setInterval(draw, 80);
  return {
    update: (next) => {
      label = next;
    },
    stop: (finalText, ok = true) => {
      clearInterval(timer);
      process.stdout.write(`\r\x1b[K${ok ? style.green("◇") : style.yellow("▲")}  ${finalText}\n\x1b[?25h`);
    },
  };
}

/** Draw a rounded box around lines (ANSI-aware width). */
export function box(title: string, lines: readonly string[]): void {
  const strip = (value: string): string => value.replace(/\x1b\[[0-9;]*m/g, "");
  const inner = Math.max(strip(title).length + 2, ...lines.map((line) => strip(line).length)) + 2;
  const top = `${style.gray("╭─")} ${style.bold(title)} ${style.gray("─".repeat(Math.max(0, inner - strip(title).length - 3)) + "╮")}`;
  console.log(top);
  for (const line of lines) {
    console.log(`${style.gray("│")} ${line}${" ".repeat(inner - strip(line).length - 1)}${style.gray("│")}`);
  }
  console.log(style.gray(`╰${"─".repeat(inner)}╯`));
}
