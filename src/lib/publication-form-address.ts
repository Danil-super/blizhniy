export function readPublicationAddress(data: FormData) {
  const read = (name: string) => String(data.get(name) ?? '').trim();
  const mode = read('locationMode');
  const publicPoint = mode === 'exact' && read('mapPointSelected') === '1';
  const privatePoint = mode === 'city' && read('privateMapPoint') === '1';
  const point = publicPoint || privatePoint;
  const coordinate = (name: string) => {
    const value = read(name);
    return point && value ? Number(value.replace(',', '.')) : null;
  };
  const address = mode === 'text' || publicPoint ? read('address') :
    privatePoint ? read('privateAddress') || read('address') : '';
  return { address: address || null, latitude: coordinate('lat'), longitude: coordinate('lng'),
    showExactAddress: publicPoint || mode === 'text' && Boolean(address) };
}
