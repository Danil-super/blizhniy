import {AdminTariffError} from './admin-tariff-contract';
import {authJson} from './auth-http';
import {readProductionAuthConfig} from './production-auth-config';
import {getProductionAccountDatabase} from './production-auth-runtime';
import {readTariffOperatorConfig} from './hosted-user-access-config';
import {callHostedTariffOperator,callLocalTariffOperator} from './local-user-access-operator-client';
import {createAdminTariffHandler} from './admin-tariff-http';
import {readAdminTariffs} from './postgres-admin-tariff-read';
export async function handleAdminTariffRequest(request:Request){
  try{
    const operator=readTariffOperatorConfig(),config=readProductionAuthConfig();
    if(!config)return authJson({error:{code:'NOT_FOUND'}},404);
    let viewOnly=false;
    const response=await createAdminTariffHandler(config,async()=>{
      const {db,limiter}=await getProductionAccountDatabase(config);
      return {limiter,execute:async(token,command,signal)=>{
        if(operator?.mode==='hosted'){
          try{return await callHostedTariffOperator(token,command,signal,operator.socketPath);}
          catch(error){
            if(command.action!=='list'||signal.aborted||!(error instanceof AdminTariffError)||error.code!=='TARIFF_UNAVAILABLE')throw error;
            // Re-authorize using the web role. These revisions cannot authorize any operator edits.
            viewOnly=true;
            return readAdminTariffs(db,token,command);
          }
        }
        if(operator)return callLocalTariffOperator(operator.socketPath,token,command,signal);
        return readAdminTariffs(db,token,command);
      }};
     })(request);
    if(viewOnly&&response.ok)response.headers.set('X-Blizhniy-Tariff-Mode','read-only');
    return response;
  }catch{return authJson({error:{code:'TARIFF_UNAVAILABLE'}},503);}
}
