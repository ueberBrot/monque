import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";

const CommandSearch = ({
  commands,
  onClose,
}: {
  readonly commands: readonly {
    label: string;
    run: () => void;
  }[];
  readonly onClose: () => void;
}) => (
  <Command>
    <CommandInput autoFocus aria-label="Search commands" placeholder="Search commands…" />
    <CommandList>
      <CommandEmpty>No commands found.</CommandEmpty>
      {commands.map((command) => (
        <CommandItem
          key={command.label}
          onSelect={() => {
            command.run();
            onClose();
          }}
        >
          {command.label}
        </CommandItem>
      ))}
    </CommandList>
  </Command>
);

export { CommandSearch };
