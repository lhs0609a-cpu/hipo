const labels = new Map([
  ['entertainment', ['연예', '🎬']], ['sports', ['스포츠', '⚽']],
  ['influencer', ['인플루언서', '📱']], ['business', ['비즈니스', '💼']],
  ['creator', ['크리에이터', '🎨']], ['other', ['기타', '📦']],
]);

export function watchlistCategories(items) {
  const counts = new Map();
  for (const item of items) {
    const id = item.category || 'other';
    counts.set(id, (counts.get(id) || 0) + 1);
  }
  return Array.from(counts, ([id, stockCount]) => {
    const [name, icon] = labels.get(id) || [id, '📦'];
    return { id, name, icon, stockCount };
  });
}
