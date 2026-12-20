import { createContext, type RefObject } from 'react';

type Guard = (action: () => void) => void;
export const VaultNavigation = createContext<RefObject<Guard | null> | null>(null);

export const SceneContext = createContext<{
  scenes: { id: string; name: string }[];
  run: (id: string) => void;
  busy: boolean;
  openEditor: () => void;
} | null>(null);
