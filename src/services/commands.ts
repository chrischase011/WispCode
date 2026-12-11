import { shallowRef, triggerRef } from 'vue';
import { eventToChord, parseKeybinding } from './keybindings';

export interface CommandDefinition {
  /** Stable identifier, e.g. `file.save`. */
  id: string;
  /** Action-first title shown in the command palette and menus. */
  title: string;
  category: string;
  /** Default keybinding in `Mod+Shift+P` notation. */
  keybinding?: string;
  /** Whether the command can run right now. Unavailable commands are hidden from the palette. */
  enabled?: () => boolean;
  /** Commands that make no sense in the palette (e.g. "close dialog") set this to false. */
  palette?: boolean;
  /** Whether the shortcut still works while a terminal has focus; other keys go to the shell. */
  inTerminal?: boolean;
  run: () => void | Promise<void>;
}

export interface RegisteredCommand extends CommandDefinition {
  chord: string | null;
}

type ErrorReporter = (command: RegisteredCommand, error: unknown) => void;

/**
 * The single source for actions. The command palette, keyboard shortcuts and
 * buttons all run commands through here so they behave the same way.
 */
export class CommandRegistry {
  // Held in a shallow ref so views that list commands (the palette) update when
  // commands are added or removed.
  private readonly registered = shallowRef(new Map<string, RegisteredCommand>());
  private readonly byChord = new Map<string, RegisteredCommand>();
  private reportError: ErrorReporter = (_command, error) => {
    console.error(error);
  };

  private get byId(): Map<string, RegisteredCommand> {
    return this.registered.value;
  }

  onError(reporter: ErrorReporter): void {
    this.reportError = reporter;
  }

  register(definition: CommandDefinition): () => void {
    if (this.byId.has(definition.id)) {
      throw new Error(`Command "${definition.id}" is already registered`);
    }
    const chord = definition.keybinding ? parseKeybinding(definition.keybinding) : null;
    if (chord) {
      const existing = this.byChord.get(chord);
      if (existing) {
        throw new Error(`Keybinding ${chord} for "${definition.id}" is already used by "${existing.id}"`);
      }
    }
    const command: RegisteredCommand = { ...definition, chord };
    this.byId.set(command.id, command);
    if (chord) this.byChord.set(chord, command);
    triggerRef(this.registered);
    return () => {
      this.byId.delete(command.id);
      if (chord) this.byChord.delete(chord);
      triggerRef(this.registered);
    };
  }

  get(id: string): RegisteredCommand | undefined {
    return this.byId.get(id);
  }

  isEnabled(id: string): boolean {
    const command = this.byId.get(id);
    return command !== undefined && (command.enabled?.() ?? true);
  }

  /** Commands shown in the palette right now. */
  available(): RegisteredCommand[] {
    return [...this.byId.values()].filter((c) => c.palette !== false && (c.enabled?.() ?? true));
  }

  async execute(id: string): Promise<boolean> {
    const command = this.byId.get(id);
    if (!command || !(command.enabled?.() ?? true)) return false;
    try {
      await command.run();
    } catch (error) {
      this.reportError(command, error);
    }
    return true;
  }

  /** Runs the command bound to a keyboard event. Returns true when one ran. */
  handleKeyEvent(event: KeyboardEvent, context: { inTerminal?: boolean } = {}): boolean {
    const chord = eventToChord(event);
    if (!chord) return false;
    const command = this.byChord.get(chord);
    if (!command || !(command.enabled?.() ?? true)) return false;
    if (context.inTerminal && !command.inTerminal) return false;
    event.preventDefault();
    event.stopPropagation();
    void this.execute(command.id);
    return true;
  }
}

export const commands = new CommandRegistry();
