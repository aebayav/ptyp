// Teklif rotaları ve toplu teklif tarafından paylaşılan SQL parçası ve sabitler.
export const VALID_CURRENCIES = ['TRY', 'USD', 'EUR'];

export const QUOTE_SELECT = `
  SELECT q.*, m.name AS material_name, m.code AS material_code, m.unit, m.quantity,
         s.name AS supplier_name
  FROM quotes q
  JOIN materials m ON m.id = q.material_id
  JOIN suppliers s ON s.id = q.supplier_id
`;
