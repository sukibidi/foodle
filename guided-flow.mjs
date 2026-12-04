export function tableBill(orders) {
  const eligible = orders.filter(order => !order.bill_status);
  return { ids: eligible.map(order => order.id), subtotal: eligible.reduce((total, order) => total + order.subtotal_sen, 0) };
}
