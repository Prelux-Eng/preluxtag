# Calhas no PRELUX

Medidas em centímetros; volume exibido e armazenado em m³. Base e altura substituem X e Z nos formulários; comprimento substitui Y. Placas conservam largura, altura e espessura.

## Perfis de seção constante

| Perfil | Área líquida de concreto (cm²) |
| --- | --- |
| U retangular | base externa × altura externa − largura do vão × profundidade do vão |
| Trapezoidal | (base superior externa + inferior externa) × altura externa ÷ 2 − (base superior interna + inferior interna) × profundidade interna ÷ 2 |
| V triangular | base externa × altura externa ÷ 2 − base interna × profundidade interna ÷ 2 |
| Semicircular | π × (raio externo² − raio interno²) ÷ 2 |
| Semielíptica | π × (largura externa × altura externa − largura interna × profundidade interna) ÷ 4 |
| Seção especial | área líquida de concreto informada a partir do desenho/CAD |

**Volume (m³) = área líquida (cm²) × comprimento (cm) ÷ 1.000.000.** Peso (kg) = volume × densidade configurada na Engenharia. A prévia usa 2.500 kg/m³; a gravação e o planejamento usam a densidade da organização/versão.

As fórmulas descrevem perfis uniformes e alinhados ao topo. Para recortes, bordas, abas, fundos curvos especiais ou outra seção, informe a área líquida do desenho. Peças cuja seção varia ao longo do comprimento precisam de uma área média equivalente calculada no projeto e devem ser registradas como seção especial. Nenhuma espessura é presumida.

## Cadastro e formas

1. Em Pedidos, selecione Calha e o perfil. Preencha somente as medidas apresentadas.
2. O banco recalcula o volume e o peso e guarda a geometria em `piece_types.custom_fields.channelGeometry`.
3. Em Cadastro → Formas, selecione Forma própria de calha e preencha o mesmo perfil e todas as medidas, incluindo o comprimento.
4. O catálogo armazena a geometria em `mold_catalog.channel_geometry`. O vínculo usa `piece_type_molds` com papel `calha`; o registro físico continua em `molds`.
5. Sem forma ativa idêntica, a peça fica aguardando forma e não recebe posição nem prazo fictício. Ao cadastrar a forma, os vínculos compatíveis e o planejamento são atualizados.
6. A forma ocupa uma das posições existentes e segue preparação, concretagem, cura e acabamento já configurados. Uma forma própria por perfil/medidas é programada numa única posição durante o horizonte da fila, evitando duplicá-la fisicamente.

O perfil de uma forma não pode ser alterado depois de cadastrado; outra geometria exige outro cadastro. Calhas já vinculadas a pedidos preservam suas medidas. Status, retirada e exclusão continuam no fluxo existente de formas.

Referência geométrica: [National Irrigation Administration — seções e volume de canais pré-moldados](https://omcrs.nia.gov.ph/?q=system/files/mc/2016-039.pdf).
