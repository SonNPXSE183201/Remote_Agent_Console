import { lazy } from 'react'

export const TerminalView=lazy(()=>import('./features/terminal/TerminalView').then(m=>({default:m.TerminalView})))
export const FilesPage=lazy(()=>import('./features/files/FilesPage').then(m=>({default:m.FilesPage})))
export const AccountsPage=lazy(()=>import('./features/accounts/AccountsPage').then(m=>({default:m.AccountsPage})))
export const BoardPage=lazy(()=>import('./features/board/BoardPage').then(m=>({default:m.BoardPage})))
export const TimelinePage=lazy(()=>import('./features/timeline/TimelinePage').then(m=>({default:m.TimelinePage})))
