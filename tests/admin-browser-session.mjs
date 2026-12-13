// Supply the server-side session for this synthetic loopback fixture only.
export async function useSyntheticAdmin(context,origin){
 if(new URL(origin).hostname!=='127.0.0.1')throw Error('Loopback only');
 await context.addCookies([{name:'__Host-blizhniy_session',value:'a'.repeat(64),url:origin.replace('http:','https:'),secure:true,httpOnly:true,sameSite:'Lax'}]);
}
