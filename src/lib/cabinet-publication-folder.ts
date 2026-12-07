import {ListingDraftInputError} from './listing-draft-contract.ts';

export type CabinetPublicationFolder = 'active' | 'archive';
export const cabinetPublicationFolderHeader = 'X-Blizhniy-Cabinet-Folder';

export function parseCabinetPublicationFolder(value: string | null): CabinetPublicationFolder | undefined {
 if (value === null) return undefined;
 if (value === 'active' || value === 'archive') return value;
 throw new ListingDraftInputError();
}
