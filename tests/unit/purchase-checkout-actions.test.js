import { beforeEach, describe, expect, it, vi } from 'vitest';

// Exercise the real component's event handlers without a browser or live payments.
const state = vi.hoisted(() => ({ slots: [], index: 0, request: vi.fn() }));
vi.mock('react', async importOriginal => {
  const actual = await importOriginal();
  return { ...actual,
    useState: initial => {
      const index = state.index++;
      if (!(index in state.slots)) state.slots[index] = typeof initial === 'function' ? initial() : initial;
      return [state.slots[index], value => { state.slots[index] = typeof value === 'function' ? value(state.slots[index]) : value; }];
    },
    useRef: initial => { const index = state.index++; state.slots[index] ||= { current: initial }; return state.slots[index]; },
    useEffect: () => {},
  };
});
vi.mock('@/lib/authClient', () => ({ auth: { currentUser: null } }));
vi.mock('@/lib/pixCheckout', () => ({ requestPixCharge: (...args) => state.request(...args) }));
const { default: PurchaseCheckout } = await import('@/components/delivery/PurchaseCheckout');
const props = { orderId: 'test-order', onCharge: vi.fn(), onApproved: vi.fn() };
function render(overrides = {}) { state.index = 0; return PurchaseCheckout({ ...props, ...overrides }); }
function text(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (Array.isArray(node)) return node.map(text).join('');
  if (typeof node !== 'object') return String(node);
  return text(node.props?.children);
}
function nodes(node) {
  if (!node || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(nodes);
  return [node, ...nodes(node.props?.children)];
}
function button(tree, label) {
  const result = nodes(tree).find(node => node.type === 'button' && text(node).includes(label));
  if (!result) throw new Error(`Botão não encontrado: ${label}`);
  return result;
}
// A escolha do pacote fica na lista compacta (PacotesCompactos): o teste chama o onSelect dela.
function pacotes(tree) {
  const result = nodes(tree).find(node => node.type?.name === 'PacotesCompactos');
  if (!result) throw new Error('Lista de pacotes não encontrada');
  return result;
}
beforeEach(() => {
  state.slots = []; state.index = 0; state.request.mockReset(); props.onCharge.mockClear();
  state.request.mockResolvedValue({ ok: true, data: { paymentId: 'payment-test', qrCode: 'pix-test-code' } });
});

describe('checkout em um clique após escolher pacote', () => {
  it('não cria PIX só por entrar na página', () => {
    render();
    expect(state.request).not.toHaveBeenCalled();
  });
  it('tocar no pacote já gera o PIX daquele pacote e exibe o código', async () => {
    pacotes(render()).props.onSelect('combo_carta');
    await Promise.resolve(); await Promise.resolve();
    expect(state.request).toHaveBeenCalledExactlyOnceWith({ orderId: 'test-order', sku: 'combo_carta' });
    const tree = render();
    expect(nodes(tree).some(node => node.type === 'textarea' && node.props.value === 'pix-test-code')).toBe(true);
    expect(text(tree)).toContain('Copiar código Pix');
    expect(props.onCharge).toHaveBeenCalledWith(expect.objectContaining({ sku: 'combo_carta' }));
  });
  it('sem oferta de recuperação não mostra o card "Seu pacote" (a lista já paga)', () => {
    expect(text(render())).not.toContain('Seu pacote');
    expect(text(render())).toContain('Prefere cartão de crédito?');
  });
  it('impede duas cobranças com clique duplo', async () => {
    let resolve;
    state.request.mockImplementation(() => new Promise(done => { resolve = done; }));
    const action = pacotes(render()).props.onSelect;
    action('combo');
    action('combo');
    expect(state.request).toHaveBeenCalledTimes(1);
    resolve({ ok: true, data: { paymentId: 'test', qrCode: 'pix' } });
    await Promise.resolve(); await Promise.resolve();
  });
  it('reutiliza o PIX válido quando toca de novo no mesmo pacote', async () => {
    pacotes(render()).props.onSelect('combo');
    await Promise.resolve(); await Promise.resolve();
    pacotes(render()).props.onSelect('combo');
    await Promise.resolve();
    expect(state.request).toHaveBeenCalledTimes(1);
  });
  it('trocar de pacote gera um PIX novo do pacote tocado', async () => {
    pacotes(render()).props.onSelect('combo');
    await Promise.resolve(); await Promise.resolve();
    pacotes(render()).props.onSelect('audio_only');
    await Promise.resolve(); await Promise.resolve();
    expect(state.request).toHaveBeenCalledTimes(2);
    expect(state.request.mock.calls[1][0].sku).toBe('audio_only');
  });
  it('mostra erro e permite repetir sem um passo extra de revisão', async () => {
    state.request.mockResolvedValueOnce({ ok: false, error: 'Serviço indisponível.' });
    pacotes(render()).props.onSelect('combo');
    await Promise.resolve(); await Promise.resolve();
    expect(text(render())).toContain('Serviço indisponível.');
    await button(render(), 'Tentar Pix novamente').props.onClick();
    expect(text(render())).toContain('Copiar código Pix');
  });
  it('Efí fora do ar: leva o cliente para o link de pagamento em vez de mostrar erro', async () => {
    const original = globalThis.window;
    globalThis.window = { location: { href: '' } };
    try {
      state.request.mockResolvedValueOnce({ ok: true, data: { paymentId: 'inf_x', qrCode: '', checkoutUrl: 'https://checkout.infinitepay.io/x/y', provider: 'infinitepay' } });
      pacotes(render()).props.onSelect('combo');
      await Promise.resolve(); await Promise.resolve();
      expect(globalThis.window.location.href).toBe('https://checkout.infinitepay.io/x/y');
      expect(text(render())).not.toContain('Não foi possível preparar o código PIX');
    } finally {
      globalThis.window = original;
    }
  });
  it('não exibe mais opção de créditos no checkout', () => {
    expect(text(render())).not.toContain('Prefiro usar meus créditos');
    expect(text(render())).not.toContain('Confirmar uso de');
  });
  it('mantém SKU específico da oferta de recuperação', async () => {
    await button(render({ promo: '48h' }), 'Pagar com Pix').props.onClick();
    expect(state.request).toHaveBeenCalledWith({ orderId: 'test-order', sku: 'recovery_combo_48h' });
  });
});

describe('checkout da entrega usa a lista compacta', () => {
  it('passa o pacote marcado e a ação de pagar para a lista', () => {
    const lista = pacotes(render());
    expect(lista.props.selecionado).toBe('combo');
    expect(lista.props.pagarAoEscolher).toBe(true);
    expect(typeof lista.props.onSelect).toBe('function');
  });
});

describe('forma de pagar no painel', () => {
  it('oferece Pix e Cartão e não gera Pix ao abrir direto no cartão', () => {
    button(render(), 'Prefere cartão de crédito?').props.onClick();
    const tree = render();
    expect(text(tree)).toContain('Como você quer pagar?');
    expect(text(tree)).toContain('Cartão de crédito');
    expect(state.request).not.toHaveBeenCalled();
  });
});
