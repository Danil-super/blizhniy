export const workCompletionLabels={
 in_progress:'В работе',review:'На приёмке',revision_requested:'На доработке',completed:'Завершён',
 cancelled:'Отменён',not_completed:'Не выполнен',
} as const;
export type WorkCompletionState=keyof typeof workCompletionLabels;
export type WorkCompletionAction='submit'|'accept'|'revise'|'cancel'|'fail'|'decline';
export function completionNotificationKey(action:WorkCompletionAction,applicationId:string,revision:number){
 const recipient=action==='submit'||action==='decline'?'customer':'contractor';
 return `work_completion_${recipient}:${applicationId}:${revision}`;
}
export function orderFinished(state?:WorkCompletionState|null){
 return state==='completed'||state==='cancelled'||state==='not_completed';
}
export function completionChoices(state:WorkCompletionState,customer:boolean,outcomesEnabled=true):WorkCompletionAction[]{
 if(orderFinished(state))return [];
 if(!outcomesEnabled){
  if(customer)return state==='review'?['accept','revise']:[];
  return state==='review'?[]:['submit'];
 }
 if(customer)return state==='review'?['accept','revise','fail']:['cancel','fail'];
 return state==='review'?[]:['submit','decline'];
}
export type WorkCompletionSnapshot={state:WorkCompletionState;revision:number;outcomesEnabled:boolean};
