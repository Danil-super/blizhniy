// An interrupted dispatch may already have reached the provider. Keep the
// existing public snapshot shape while offering recovery instead of cancellation.
export function checkoutForCustomer<T extends {order:{status:string};dispatchUncertain?:true}>(snapshot:T|null){
 if(!snapshot?.dispatchUncertain)return snapshot;
 const {dispatchUncertain,order,...rest}=snapshot;
 return {...rest,order:dispatchUncertain&&order.status==='created'?{...order,status:'pending' as const}:order};
}
