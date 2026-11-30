// Busca de produto por nome (PDV): ignora acento e maiúscula, aceita palavras em
// qualquer ordem ("pao queijo" acha "Pão de Queijo") e coloca na frente quem
// COMEÇA com o que foi digitado — antes, em ordem alfabética pura e cortada em 8,
// o "queijo mussarela" nunca aparecia no meio de tantos "sabor queijo".

export function normalizeSearch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export type SearchableProduct = { name: string; barcode: string | null };

export function buildProductIndex<T extends SearchableProduct>(products: T[]) {
  return products.map((product) => ({ product, name: normalizeSearch(product.name) }));
}

export function searchProducts<T extends SearchableProduct>(index: { product: T; name: string }[], query: string): T[] {
  const q = normalizeSearch(query);
  if (!q) return [];
  const words = q.split(" ");
  const hits: { product: T; rank: number }[] = [];
  for (const entry of index) {
    const byName = words.every((w) => entry.name.includes(w));
    const byBarcode = !!entry.product.barcode && entry.product.barcode.includes(q);
    if (!byName && !byBarcode) continue;
    // 0: nome começa com o que foi digitado; 1: começa com a primeira palavra;
    // 2: alguma palavra do nome começa com ela; 3: só contém no meio
    const first = words[0];
    const rank = entry.name.startsWith(q)
      ? 0
      : entry.name.startsWith(first)
        ? 1
        : entry.name.split(" ").some((part) => part.startsWith(first))
          ? 2
          : 3;
    hits.push({ product: entry.product, rank });
  }
  return hits.sort((a, b) => a.rank - b.rank || a.product.name.localeCompare(b.product.name, "pt-BR")).map((h) => h.product);
}
