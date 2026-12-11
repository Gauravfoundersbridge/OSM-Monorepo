import { PackageInput, ShipmentRecord } from './types';

export function packagesFromRecord(record: ShipmentRecord): PackageInput[] {
  return record.packages.map((p) => ({
    lengthMm: p.lengthMm,
    widthMm: p.widthMm,
    heightMm: p.heightMm,
    declaredWeightG: p.packedWeightG ?? p.declaredWeightG,
    contents: p.contents ?? undefined,
  }));
}

export const defaultPackage = (weightG = 500): PackageInput => ({
  lengthMm: 250,
  widthMm: 200,
  heightMm: 100,
  declaredWeightG: weightG,
});
