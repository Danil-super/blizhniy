export const workCompletionLabels={
 in_progress:'В работе',review:'На приёмке',revision_requested:'На доработке',completed:'Завершён',
} as const;
export type WorkCompletionState=keyof typeof workCompletionLabels;
export type WorkCompletionAction='submit'|'accept'|'revise';
export type WorkCompletionSnapshot={state:WorkCompletionState;revision:number};
