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
export const AttachIcon = () => <Icon><path d="m13 7.500-5.250 5.250a3.250 3.250 0 0 1-4.600-4.600L8.750 2.550a2.150 2.150 0 0 1 3.050 3.050L6.300 11.100a1.050 1.050 0 0 1-1.500-1.500L9.750 4.700" /></Icon>;
export const FileIcon = () => <Icon><path d="M4 2.500h5L12.500 6v7a.75.75 0 0 1-.75.75H4a.75.75 0 0 1-.75-.75V3.250A.75.75 0 0 1 4 2.500zM8.750 2.750V6.250h3.500" /></Icon>;
export const StopIcon = () => <Icon><rect x="4.500" y="4.500" width="7" height="7" rx="1.250" fill="currentColor" /></Icon>;
export const ChevronIcon = () => <Icon><path d="m5 6.500 3 3 3-3" /></Icon>;
export const CopyIcon = () => <Icon><rect x="5.500" y="5.500" width="8" height="8" rx="1.500" /><path d="M10.500 5.500V4A1.500 1.500 0 0 0 9 2.500H4A1.500 1.500 0 0 0 2.500 4v5A1.500 1.500 0 0 0 4 10.500h1.500" /></Icon>;
export const CheckIcon = () => <Icon><path d="m3.500 8.500 3 3 6-7" /></Icon>;
export const ChatIcon = () => <Icon><path d="M2.500 6V4.500a1.500 1.500 0 0 1 1.500-1.500h8a1.500 1.500 0 0 1 1.500 1.500V6M2.500 10v1.500A1.500 1.500 0 0 0 4 13h8a1.500 1.500 0 0 0 1.500-1.500V10M5 8h6M9 6l2 2-2 2" /></Icon>;
export const OpenCodeIcon = () => <Icon><path d="M3.750 2.750h8.500v10.500h-8.500zM6.250 6.250h3.500v4.500h-3.500z" /></Icon>;
export const AgentIcon = ({ of }: { of?: string }) => (of === "opencode" ? <OpenCodeIcon /> : <ClaudeIcon />);
