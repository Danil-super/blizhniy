import * as validation from '../src/lib/cabinet-field-validation.ts';
import {formModule} from './listing-form-module.mjs';
import {loadAdminModule} from './admin-module.mjs';
export const moderationModule=formModule('postgres-listing-moderation',{
 './cabinet-field-validation.ts':validation,
 './postgres-listing-form':formModule('postgres-listing-form'),
 './admin-authorization':loadAdminModule('admin-authorization'),
});
