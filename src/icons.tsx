import type { ReactNode } from "react";

const Icon = ({ children }: { children: ReactNode }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

export const ShellIcon = () => <Icon><path d="m3 4.500 3.500 3.500L3 11.500M8.500 11.500H13" /></Icon>;
export const ClaudeIcon = () => <Icon><path d="M8 2.500v11M3.240 5.250l9.520 5.500M12.760 5.250l-9.520 5.500" /></Icon>;
export const PlusIcon = () => <Icon><path d="M8 3.500v9M3.500 8h9" /></Icon>;
export const CloseIcon = () => <Icon><path d="m4.500 4.500 7 7M11.500 4.500l-7 7" /></Icon>;
export const FolderIcon = () => <Icon><path d="M2 4.500a1 1 0 0 1 1-1h3l1.500 1.500H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z" /></Icon>;
export const HistoryIcon = () => <Icon><circle cx="8" cy="8" r="5.500" /><path d="M8 5v3l2 1.500" /></Icon>;
export const SplitIcon = () => <Icon><rect x="2.500" y="3" width="11" height="10" rx="1.500" /><path d="M8 3v10" /></Icon>;
export const SearchIcon = () => <Icon><circle cx="7" cy="7" r="4.250" /><path d="m10.250 10.250 3.250 3.250" /></Icon>;
export const SidebarIcon = () => <Icon><rect x="2" y="3" width="12" height="10" rx="2" /><path d="M6 3v10" /></Icon>;
export const BranchIcon = () => <Icon><circle cx="4.500" cy="4" r="1.500" /><circle cx="4.500" cy="12" r="1.500" /><circle cx="11.500" cy="5" r="1.500" /><path d="M4.500 5.500v5M11.500 6.500c0 2.500-3 2.500-7 3" /></Icon>;
export const SendIcon = () => <Icon><path d="M8 13V3.500M4 7.250 8 3.250l4 4" /></Icon>;
export const MusicIcon = () => <Icon><path d="M6 12V3.750l7-1.250v8" /><circle cx="4.250" cy="12" r="1.750" /><circle cx="11.250" cy="10.500" r="1.750" /></Icon>;
export const PlayIcon = () => <Icon><path fill="currentColor" d="M5.500 3.500v9l7-4.500z" /></Icon>;
export const PauseIcon = () => <Icon><path strokeWidth="2.250" d="M5.750 4v8M10.250 4v8" /></Icon>;
export const NextIcon = () => <Icon><path fill="currentColor" d="M4 4v8l6-4z" /><path d="M12 4v8" /></Icon>;
export const PreviousIcon = () => <Icon><path fill="currentColor" d="M12 4v8L6 8z" /><path d="M4 4v8" /></Icon>;
export const ThemeIcon = () => <Icon><circle cx="8" cy="8" r="5.500" /><path fill="currentColor" d="M8 2.500a5.500 5.500 0 0 1 0 11z" /></Icon>;
