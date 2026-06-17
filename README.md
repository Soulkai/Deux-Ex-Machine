# D&C RPG WhatsApp Bot — v0.1.0

Bot local em **Node.js + whatsapp-web.js + SQLite** para auxiliar um RPG medieval/fantasia de cards por WhatsApp.

## O que já vem nessa versão

- Prefixo único: `$`
- Ativação por grupo com `$ativarbot`
- Boas-vindas por grupo com `$ativarboasvindas mensagem`
- Registro de player com escolha de raça, classe e cidade
- Menções reais de players usando `@player`
- Banco SQL local em SQLite
- Banco Central do RPG com 1 Quintilhão de Gold
- Criação de cidades custando 500M do Banco Central
- Banco próprio por cidade
- Sistema de Gold, XP, Level e atributos distribuíveis
- Loja global e compra de itens
- Loja de cidade para melhorias
- Cargos e salários semanais
- Extrato financeiro
- PIB do RPG
- Áreas por grupo, caminhos e viagens entre grupos
- Spawns de caça/coleta com respawn às 00:00 e 12:00 BRT
- Ferramentas com durabilidade 10/10 quando compradas como categoria `Ferramenta`
- Inventário
- Foto de personagem
- Criação de card landscape e card quadrado com texto sobre imagem

---

## Instalação

```bash
npm install
cp .env.example .env
npm start
```

Depois escaneie o QR Code no terminal.

> Recomendado: usar Node.js 18+.

---

## Configuração do admin

1. Rode o bot.
2. Envie no WhatsApp:

```txt
$meuid
```

3. Copie o ID retornado e coloque no `.env`:

```env
ADMINS=556799999999@c.us
```

Para vários admins:

```env
ADMINS=556799999999@c.us,556788888888@c.us
```

---

## Primeiros passos no WhatsApp

No grupo onde o bot deve funcionar:

```txt
$ativarbot
```

Configurar boas-vindas:

```txt
$ativarboasvindas Bem-vindo ao RPG! Ajuste sua privacidade, adicione o bot aos contatos e use $registrar Nome para criar seu personagem.
```

Criar raças:

```txt
$addraca Humano
$addraca Elfo
```

Criar classes:

```txt
$addclass Arqueiro
$addclass Guerreiro
```

Criar cidade:

```txt
$addcity Eldoria
```

No grupo principal da cidade:

```txt
$definircity Eldoria
```

No grupo de área:

```txt
$registrararea Floresta dos Ventos
```

Criar caminho com áreas usando aspas:

```txt
$caminho "Eldoria" "Floresta dos Ventos" Free
$caminho "Floresta dos Ventos" "Eldoria" Free
```

---

## Registro do player

```txt
$registrar Soulkai
```

Fluxo:

1. Escolha de raça
2. Escolha de classe
3. Escolha de cidade inicial

Valores iniciais:

- Gold: 3.000
- Level: 1
- XP: 0
- Atributos: 20.000

---

## Loja global

Adicionar item:

```txt
$additemloja
Nome: Espada Comum
Level: 1
Categoria: Arma
Preço: 300
```

Listar loja:

```txt
$loja
```

Comprar:

```txt
$comprar Espada Comum
```

Se a categoria for `Ferramenta`, o item comprado entra com durabilidade 10/10.

---

## Loja de cidade

Admin adiciona melhoria:

```txt
$lojacity add Muralha de Madeira 50000
```

Listar melhorias:

```txt
$lojacity
```

Líder de Cidade compra melhoria:

```txt
$citycomprar Muralha de Madeira
```

O valor sai do banco da cidade e volta para o Banco Central.

---

## Cargos e salários

Criar cargo:

```txt
$criarcargo Guarda 5000
```

Adicionar cargo:

```txt
$addcargo @player Guarda
```

Ajustar salário de cargo da cidade:

```txt
$ajustarsalario Guarda 7000
```

Pagar salários semanais manualmente:

```txt
$pagarsalarios
```

---

## Sistema econômico

Extrato pessoal:

```txt
$extrato
```

Admin vendo outro player:

```txt
$extrato @player
```

Extrato da cidade:

```txt
$extrato cidade
```

Extrato do Banco Central:

```txt
$extrato banco
```

PIB:

```txt
$pib
```

Ajustar inflação manualmente:

```txt
$setinflacao 1.05
```

---

## Caça e coleta

Cadastrar spawn na área atual:

```txt
$setspawn
Nome: Falcões Do Vento
Tipo: Caça
Quantidade: 1000
Ferramenta: Nenhuma
Drops: 10 Gold 100%, 200 XP 100%, Penas de Falcão 4%, Garras de Falcão 2%
```

Coleta:

```txt
$setspawn
Nome: Erva de Altitude
Tipo: Coleta
Quantidade: 4
Ferramenta: Tesoura
Drops: Erva de Altitude 50%
```

Caçar:

```txt
$caca Falcões Do Vento 20
```

Coletar:

```txt
$coleta Erva de Altitude
```

Ver área:

```txt
$infoarea
```

Limites:

- 75 caças por ciclo
- 150 caças por dia
- Ciclos às 00:00 e 12:00 BRT
- Respawn completa todos os spawns até o máximo

---

## Transferências

PIX entre players na mesma área:

```txt
$pix @player 500
```

Transferir item na mesma área:

```txt
$transferir item @player Pena de Falcão 5
```

---

## Foto de personagem

Envie uma imagem com legenda:

```txt
$fotoperfil
```

Ou responda uma imagem com:

```txt
$fotoperfil
```

---

## Criar cards

Card landscape de habilidade:

```txt
$criarcard
Nome: Olho de Falcão
Atributo: Suplementar
Gasto: Mg: -3.000 p/ uso
Level: 1
```

Envie junto com uma imagem ou responda uma imagem com o comando.

Card quadrado de personagem:

```txt
$criarcardpp
Nome: Soulkai
Classe: Arqueiro
Raça: Humano
Level: 1
Atk: 4.000
Def: 4.000
Hp: 4.000
Ag: 4.000
Mg: 4.000
```

---

## Observações importantes

- O bot precisa ser admin nos grupos para adicionar/remover players.
- Players precisam ajustar privacidade e adicionar o bot aos contatos para permitir movimentação entre grupos.
- `whatsapp-web.js` depende do WhatsApp Web, então mudanças do WhatsApp podem afetar o funcionamento.
- Esta é uma base funcional/MVP. Antes de usar em produção real, teste em grupos pequenos.
