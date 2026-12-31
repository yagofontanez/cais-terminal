import type { ReactNode } from "react";

const Icon = ({ children }: { children: ReactNode }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

export const ShellIcon = () => <Icon><path d="m3 4.500 3.500 3.500L3 11.500M8.500 11.500H13" /></Icon>;
export const ClaudeIcon = () => <Icon><path d="M8 2.500v11M3.240 5.250l9.520 5.500M12.760 5.250l-9.520 5.500" /></Icon>;
export const MicIcon = () => <Icon><rect x="5.750" y="2" width="4.500" height="7.500" rx="2.250" /><path d="M3.500 7.500a4.500 4.500 0 0 0 9 0M8 12v2" /></Icon>;
export const PlusIcon = () => <Icon><path d="M8 3.500v9M3.500 8h9" /></Icon>;
export const MinusIcon = () => <Icon><path d="M3.500 8h9" /></Icon>;
export const CloseIcon = () => <Icon><path d="m4.500 4.500 7 7M11.500 4.500l-7 7" /></Icon>;
export const FolderIcon = () => <Icon><path d="M2 4.500a1 1 0 0 1 1-1h3l1.500 1.500H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z" /></Icon>;
export const HistoryIcon = () => <Icon><circle cx="8" cy="8" r="5.500" /><path d="M8 5v3l2 1.500" /></Icon>;
export const SplitIcon = () => <Icon><rect x="2.500" y="3" width="11" height="10" rx="1.500" /><path d="M8 3v10" /></Icon>;
export const SearchIcon = () => <Icon><circle cx="7" cy="7" r="4.250" /><path d="m10.250 10.250 3.250 3.250" /></Icon>;
export const SidebarIcon = () => <Icon><rect x="2" y="3" width="12" height="10" rx="2" /><path d="M6 3v10" /></Icon>;
export const BranchIcon = () => <Icon><circle cx="4.500" cy="4" r="1.500" /><circle cx="4.500" cy="12" r="1.500" /><circle cx="11.500" cy="5" r="1.500" /><path d="M4.500 5.500v5M11.500 6.500c0 2.500-3 2.500-7 3" /></Icon>;
export const SendIcon = () => <Icon><path d="M8 13V3.500M4 7.250 8 3.250l4 4" /></Icon>;
export const MusicIcon = () => <Icon><path d="M6 12V3.750l7-1.250v8" /><circle cx="4.250" cy="12" r="1.750" /><circle cx="11.250" cy="10.500" r="1.750" /></Icon>;
export const ShuffleIcon = () => <Icon><path d="M2 4.500h2.250l5.500 7H13.500M2 11.500h2.250l1.600-2M8.200 6.500l1.550-2H13.500M11.750 2.750l1.750 1.750-1.750 1.750M11.750 9.750l1.750 1.750-1.750 1.750" /></Icon>;
export const RepeatIcon = () => <Icon><path d="M2.500 7.500V6.500a2 2 0 0 1 2-2h9M11.750 2.750l1.750 1.750-1.750 1.750M13.500 8.500v1a2 2 0 0 1-2 2h-9M4.250 13.250 2.500 11.500l1.750-1.750" /></Icon>;
export const VolumeIcon = () => <Icon><path d="M2.500 6.250v3.500h2.250L8 12.500v-9L4.750 6.250zM10.500 6a2.900 2.900 0 0 1 0 4M12.250 4.250a5.300 5.300 0 0 1 0 7.500" /></Icon>;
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
export const GlobeIcon = () => <Icon><circle cx="8" cy="8" r="5.500" /><path d="M2.500 8h11M8 2.500c1.750 1.600 2.500 3.400 2.500 5.500S9.750 11.900 8 13.500C6.250 11.900 5.500 10.100 5.500 8S6.250 4.100 8 2.500z" /></Icon>;
export const ScreensIcon = () => <Icon><rect x="1.750" y="5.750" width="3.500" height="7.500" rx="1" /><path d="M7.250 13.250h6a1 1 0 0 0 1-1v-8.500a1 1 0 0 0-1-1h-9a1 1 0 0 0-1 1" /><path d="M7.750 10.750h3.500" /></Icon>;
export const DatabaseIcon = () => <Icon><ellipse cx="8" cy="4" rx="5" ry="1.900" /><path d="M3 4v8c0 1.050 2.240 1.900 5 1.900s5-.850 5-1.900V4M3 8c0 1.050 2.240 1.900 5 1.900S13 9.050 13 8" /></Icon>;
export const CameraIcon = () => <Icon><path d="M2.500 5.750a1 1 0 0 1 1-1h1.750L6.250 3h3.500l1 1.750h1.750a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z" /><circle cx="8" cy="8.750" r="2.250" /></Icon>;
export const TrashIcon = () => <Icon><path d="M3 4.750h10M6.250 4.500V3h3.500v1.500M4.500 4.750l.500 8.250h6l.500-8.250M6.750 7.250v3.500M9.250 7.250v3.500" /></Icon>;
export const DrawIcon = () => <Icon><path d="m9.750 3.750 2.500 2.500M3 13l.750-3.250 7-7a1 1 0 0 1 1.400 0l1.100 1.100a1 1 0 0 1 0 1.400l-7 7z" /></Icon>;
export const ArrowIcon = () => <Icon><path d="M3 13C4 8 7.500 5 12.750 4.250M9 2.750l4 1.500-2.250 3.500" /></Icon>;
export const BoxIcon = () => <Icon><rect x="2.500" y="4" width="11" height="8" rx="1.500" /></Icon>;
export const TextIcon = () => <Icon><path d="M3.500 4.750V3.500h9v1.250M8 3.500v9M6.250 12.500h3.500" /></Icon>;
export const UndoIcon = () => <Icon><path d="M5.500 3 2.750 5.750 5.500 8.500M3 5.750h6.250a3.500 3.500 0 0 1 0 7H6" /></Icon>;
export const ClientIcon = () => <Icon><path d="M13.500 7.250a5 5 0 0 1-5.500 5l-3.500 1.500.500-2.750a5 5 0 1 1 8.500-3.750z" /><path d="m6 5.500 1.250.500M10.750 5.500 9.500 6M6.500 9.250c.900-.800 2.100-.800 3 0" /></Icon>;
export const PointIcon = () => <Icon><path d="M7 13.250 3 3l10.250 4-4.500 1.750z" /></Icon>;
export const BackIcon = () => <Icon><path d="M9.500 3.750 5.250 8l4.250 4.250" /></Icon>;
export const ForwardIcon = () => <Icon><path d="M6.500 3.750 10.750 8 6.500 12.250" /></Icon>;
export const ReloadIcon = () => <Icon><path d="M13 8a5 5 0 1 1-1.500-3.550M13 2.750v2.500h-2.500" /></Icon>;
export const OutsideIcon = () => <Icon><path d="M9 3h4v4M13 3 7.500 8.500M11 9.500V12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2.500" /></Icon>;
export const EditIcon = () => <Icon><path d="M10.750 3.250 12.750 5.250 5.500 12.500l-2.750.750.750-2.750z" /></Icon>;
export const AccountIcon = () => <Icon><circle cx="8" cy="5.500" r="2.750" /><path d="M2.750 13.500a5.250 5.250 0 0 1 10.500 0" /></Icon>;
export const CoinIcon = () => <Icon><circle cx="8" cy="8" r="5.500" /><path d="M9.750 6.250C9.400 5.700 8.750 5.500 8 5.500c-1 0-1.750.450-1.750 1.250C6.250 8.500 9.750 7.500 9.750 9.250c0 .8-.75 1.250-1.750 1.250-.75 0-1.400-.2-1.750-.750M8 4.500v1M8 10.500v1" /></Icon>;
export const OpenCodeIcon = () => <Icon><path d="M3.750 2.750h8.500v10.500h-8.500zM6.250 6.250h3.500v4.500h-3.500z" /></Icon>;
export const AgentIcon = ({ of }: { of?: string }) => (of === "opencode" ? <OpenCodeIcon /> : <ClaudeIcon />);
export const AmbientIcon = () => <Icon><path d="M4.750 9.500a2.750 2.750 0 0 1 .3-5.480 3.750 3.750 0 0 1 7.050 1.230A2.200 2.200 0 0 1 11.500 9.500zM5.250 11.750l-.75 1.500M8.250 11.750l-.75 1.500M11.250 11.750l-.75 1.500" /></Icon>;
export const MissionsIcon = () => <Icon><path d="m2.500 4.250 1.250 1.250 2-2.500M2.500 11l1.250 1.250 2-2.500M8.500 4.500h5M8.500 11.250h5" /></Icon>;
export const GalaxyIcon = () => <Icon><circle cx="8" cy="8" r="1.750" fill="currentColor" /><path d="M8 3.750c3.500 0 5.500 1.750 5.500 4.250M8 12.250c-3.500 0-5.500-1.750-5.500-4.250M12.250 12.750v.01M3.750 3.250v.01" /></Icon>;
export const TownIcon = () => <Icon><path d="M2 13.250h12M3.250 13.250v-5h3.500M6.750 13.250V2.750h3.500v10.500M10.250 6.500h2.500v6.750M8.500 5.250v.01M8.500 7.750v.01M8.500 10.250v.01" /></Icon>;
export const ReportIcon = () => <Icon><path d="M4 2.500h8a.75.75 0 0 1 .75.75v9.500a.75.75 0 0 1-.75.75H4a.75.75 0 0 1-.75-.75v-9.500A.75.75 0 0 1 4 2.500zM5.750 5.500h4.500M5.750 8h4.500M5.750 10.500h2.500" /></Icon>;
export const DeployIcon = () => <Icon><path d="M8 3.250 13.500 12.500h-11z" /></Icon>;
export const CopiesIcon = () => <Icon><circle cx="4" cy="3.750" r="1.250" /><circle cx="4" cy="12.250" r="1.250" /><circle cx="12" cy="8" r="1.250" /><path d="M4 5v6M4 8h6.750" /></Icon>;
export const CallIcon = () => <Icon><rect x="2" y="4.500" width="8.500" height="7" rx="1.750" /><path d="m10.500 7.250 3.500-2v5.500l-3.500-2" /></Icon>;
export const MinimizeIcon = () => <Icon><path d="M4 8h8" /></Icon>;
export const MaximizeIcon = () => <Icon><rect x="4" y="4" width="8" height="8" rx="1" /></Icon>;
