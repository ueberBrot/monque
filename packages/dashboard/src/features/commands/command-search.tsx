import { useEffect, useRef } from "react";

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
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  return (
    <Command>
      <CommandInput ref={inputRef} aria-label="Search commands" placeholder="Search commands…" />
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
};

export { CommandSearch };
