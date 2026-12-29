"use strict";

// English is the source language: each text is its own key. Portuguese comes from the tables below.
const PT = {
  "Search repository…": "Buscar repositório…", "Sort": "Ordenar", "New first": "Novidades primeiro", "Latest release": "Release mais recente", "Name (A–Z)": "Nome (A–Z)",
  "Change language": "Trocar idioma", "Downloads on this PC": "Downloads no PC", "Check GitHub now": "Consultar o GitHub agora", "Check now": "Verificar agora", "Add": "Adicionar",
  "Filter by category": "Filtrar por categoria", "Mark all as seen": "Marcar tudo como visto", "No repositories yet": "Nenhum repositório ainda",
  "Add the repositories you follow to see their new releases highlighted here.": "Adicione os repositórios que você acompanha para ver as novas releases em destaque aqui.",
  "Add the first one": "Adicionar o primeiro", "Add repository": "Adicionar repositório", "Close": "Fechar", "Choose image": "Escolher imagem",
  "<strong>Click, drag</strong> or <strong>paste (Ctrl+V)</strong> an image": "<strong>Clique, arraste</strong> ou <strong>cole (Ctrl+V)</strong> uma imagem",
  "Optional · PNG, JPG, WEBP or GIF up to 5 MB · without one, the image from GitHub or the site is used": "Opcional · PNG, JPG, WEBP ou GIF até 5 MB · sem imagem, usa a do GitHub ou do site",
  "Remove image": "Remover imagem", "Search image on the web": "Buscar imagem na internet", "Name": "Nome", "E.g. VS Code": "Ex.: VS Code", "Link": "Link",
  "GitHub or any other site": "GitHub ou qualquer outro site", "https://github.com/owner/repository or https://site.com/project": "https://github.com/dono/repositorio ou https://site.com/projeto",
  "Description": "Descrição", "optional": "opcional",
  "What do you use this project for? If empty, the description from GitHub or the site is used.": "Para que você usa esse projeto? Se ficar vazio, usa a descrição do GitHub ou do site.",
  "Categories": "Categorias", "click to choose one or more": "clique para marcar uma ou mais", "Cancel": "Cancelar", "Save": "Salvar",
  "Click the color or the name to edit. Changes are saved right away. Deleting a category does not delete its repositories.": "Clique na cor ou no nome para editar. As alterações são salvas na hora. Excluir uma categoria não apaga os repositórios.",
  "Color of the new category": "Cor da nova categoria", "New category (e.g. Engines, Editors…)": "Nova categoria (ex.: Engines, Editores…)",
  "Name of the project, game, app…": "Nome do projeto, jogo, app…", "Search": "Buscar",
  "Results from the GitHub repository (README, avatar), Wikipedia and Wikimedia Commons. Click an image to use it.": "Resultados do próprio repositório no GitHub (README, avatar), da Wikipédia e do Wikimedia Commons. Clique em uma imagem para usar.",
  "Not found?": "Não achou?", "Open Google Images ↗": "Abrir no Google Imagens ↗",
  "Right-click the image → <em>Copy image address</em> and paste it below. (Or <em>Copy image</em> and Ctrl+V in the form.)": "Clique com o botão direito na imagem → <em>Copiar endereço da imagem</em> e cole abaixo. (Ou <em>Copiar imagem</em> e Ctrl+V no formulário.)",
  "https://…/image.jpg": "https://…/imagem.jpg", "Use this link": "Usar este link", "Clean up old versions": "Limpar versões antigas",
  "The newest version of each project is always kept. Older ones come selected; clear the ones you want to keep. Nothing is deleted for good: everything goes to the <strong>Recycle Bin</strong>.": "A versão mais nova de cada projeto fica sempre. As anteriores já vêm marcadas; desmarque o que quiser guardar. Nada é apagado de vez: vai tudo para a <strong>Lixeira</strong>.",
  "What to delete": "O que apagar", "Delete the files and <strong>keep the source code</strong>": "Apagar os arquivos e <strong>manter o código-fonte</strong>", "Delete the entire folder": "Apagar a pasta inteira",
  "Sort projects": "Ordenar projetos", "Largest first": "Mais pesados primeiro", "Move to the Recycle Bin": "Mover para a Lixeira",
  "Open the downloads folder": "Abrir a pasta de downloads", "Open folder": "Abrir pasta", "Suggests deleting old versions already on this PC": "Sugere apagar versões antigas que já estão no PC",
  "Remove finished, cancelled and failed items from the list": "Remover da lista os concluídos, cancelados e com erro", "Clear list": "Limpar lista", "Downloads": "Downloads",

  "Unexpected error": "Erro inesperado", "just now": "agora mesmo", "All": "Todos", "None": "Nenhum", "Favorites": "Favoritos",
  "Show only favorites (combines with the chosen category)": "Mostrar só favoritos (combina com a categoria escolhida)",
  "Show only repositories that failed in the last check": "Mostrar só os repositórios que falharam na última verificação", "With errors": "Com erro", "No category": "Sem categoria",
  "Create, rename, recolor or delete categories": "Criar, renomear, mudar cor ou excluir categorias", "Manage": "Gerenciar",
  "GitHub token configured": "Token do GitHub configurado", "Create the .env file with GITHUB_TOKEN=...": "Crie o arquivo .env com GITHUB_TOKEN=...", "No token (limit of 60 requests/hour)": "Sem token (limite de 60 consultas/hora)",
  "API: {left}/{limit} requests left": "API: {left}/{limit} consultas restantes", "Checking now…": "Verificando agora…", "Last check: {when}": "Última verificação: {when}",
  "Automatic check every {n} min": "Verificação automática a cada {n} min", "Show only repositories with errors": "Mostrar só os repositórios com erro",
  "{n} repository with errors": "{n} repositório com erro", "{n} repositories with errors": "{n} repositórios com erro",
  "Open {name}": "Abrir {name}", "NEW RELEASE": "NOVA RELEASE", "{n} NEW": "{n} NOVAS", "Edit": "Editar", "Remove": "Remover",
  "Site outside GitHub: versions are not followed": "Site fora do GitHub: sem acompanhamento de versões", "External link": "Link externo", "Open site": "Abrir site", "No published releases": "Sem releases publicadas",
  "Remove from favorites": "Remover dos favoritos", "Add to favorites": "Adicionar aos favoritos",
  "No repository matches this search.": "Nenhum repositório encontrado para essa busca.", "No repository in this category yet. Edit a repository to add it.": "Nenhum repositório nesta categoria ainda. Edite um repositório para vinculá-lo.",
  "{name} has a new release": "{name} tem release nova", "{n} repositories with new releases": "{n} repositórios com releases novas", "Edit repository": "Editar repositório",
  "Empty = use the one from the site: \"{text}\"": "Vazio = usar a do site: \"{text}\"", "Empty = use the one from GitHub: \"{text}\"": "Vazio = usar a do GitHub: \"{text}\"",
  "Discard the changes to this repository?": "Descartar as alterações deste repositório?", "Use PNG, JPG, WEBP or GIF.": "Use PNG, JPG, WEBP ou GIF.", "Image too large (maximum 5 MB).": "Imagem muito grande (máximo 5 MB).", "New": "Nova", "Name, then Enter": "Nome e Enter",
  "No categories. Create the first one below.": "Nenhuma categoria. Crie a primeira abaixo.", "Color of {name}": "Cor de {name}", "Category name": "Nome da categoria", "Delete category": "Excluir categoria", "Category saved": "Categoria salva",
  "Repositories that will lose this category: {n} (they stay in the list).": "Repositórios que perderão essa categoria: {n} (eles continuam cadastrados).", "Delete the category \"{name}\"?": "Excluir a categoria \"{name}\"?",
  "<strong>GitHub repository</strong>: its releases will be followed.": "<strong>Repositório do GitHub</strong>: as releases serão acompanhadas.",
  "<strong>Other site</strong>: saved as a shortcut (versions are not followed).": "<strong>Outro site</strong>: fica salvo como link de acesso rápido (sem acompanhar versões).",
  "Paste the full address, e.g. https://github.com/owner/repo or https://site.com/project": "Cole o endereço completo, ex.: https://github.com/dono/repo ou https://site.com/projeto",
  "Type a name to search.": "Digite um nome para buscar.", "Searching images…": "Buscando imagens…", "Nothing found. Try another term or use Google Images below.": "Nada encontrado. Tente outro termo ou use o Google Imagens abaixo.",
  "Could not read this image.": "Não consegui ler essa imagem.", "Paste a link starting with http:// or https://": "Cole um link começando com http:// ou https://",
  "Saving…": "Salvando…", "Reading the site…": "Lendo o site…", "Fetching releases…": "Buscando releases…", "Repository updated": "Repositório atualizado", "Repository added": "Repositório adicionado",
  "The source code is always included in downloads to the PC": "O código-fonte sempre vai junto nos downloads para o PC", "Source code": "Código-fonte", "generated by GitHub · always included": "gerado pelo GitHub · sempre incluído",
  "{done} of {total}": "{done} de {total}", "{done}/{total} files": "{done}/{total} arquivos", "Queued…": "Na fila…", "Queued": "Na fila", "Downloading": "Baixando", "Done": "Concluído", "Failed": "Falhou", "Cancelled": "Cancelado",
  "Download source code to the PC": "Baixar código-fonte para o PC", "Download only the source code": "Baixar só o código-fonte", "Download {n} of {total} + source code": "Baixar {n} de {total} + código-fonte",
  "Download again": "Baixar de novo", "Try again": "Tentar de novo", "Download all to the PC": "Baixar tudo para o PC",
  "Downloads the selected files + the source code to the app's downloads folder": "Baixa os arquivos marcados + o código-fonte para a pasta de downloads do app",
  "No downloads in this session.<br>Use “Download all to the PC” in a release.": "Nenhum download nesta sessão.<br>Use “Baixar tudo para o PC” em uma release.",
  "{name} downloaded": "{name} baixado", "Could not download {name}": "Falha ao baixar {name}",
  "Looking for downloaded versions…": "Procurando versões baixadas…", "Nothing to clean up: no project has more than one downloaded version.": "Nada para limpar: nenhum projeto tem mais de uma versão baixada.",
  "dev build · kept": "dev build · fica", "newest · kept": "mais nova · fica", "source code only": "só o código-fonte", "{n} of {total} old": "{n} de {total} antigas", "Show {n} versions": "Ver {n} versões",
  "Selected versions: {n} · frees {size}": "Versões marcadas: {n} · libera {size}",
  "Move the files of old versions to the Recycle Bin and keep the source code?": "Mover para a Lixeira os arquivos das versões antigas e manter o código-fonte?",
  "Move the entire folders of old versions to the Recycle Bin?": "Mover para a Lixeira as pastas inteiras das versões antigas?",
  "Versions: {n}. Frees {size}. You can restore them from the Recycle Bin.": "Versões: {n}. Libera {size}. Dá para restaurar pela Lixeira.",
  "Moving…": "Movendo…", "Versions moved to the Recycle Bin: {n} · {size} freed": "Versões movidas para a Lixeira: {n} · {size} liberados",
  "Choose what to download to the PC": "Marque o que baixar para o PC", "Include in the download to the PC": "Incluir no download para o PC", "on this PC": "no PC", "Download": "Baixar",
  "latest": "mais recente", "pre-release": "pré-release", "new": "nova", "Release notes": "Notas da release", "View on GitHub": "Ver no GitHub", "Checked {when}": "Verificado {when}", "Check this repository": "Verificar este repositório",
  "Show pre-releases": "Mostrar pré-releases", "Loading releases…": "Carregando releases…", "{n} of {total} releases": "{n} de {total} releases", "No release published yet.": "Nenhuma release publicada ainda.",
  "With errors: {names}": "Com erro: {names}", "Everything checked": "Tudo verificado", "Remove \"{name}\" from the list?": "Remover \"{name}\" da lista?", "Repository removed": "Repositório removido",
  "Theme: automatic (follows the system)": "Tema: automático (segue o sistema)", "Theme: light": "Tema: claro", "Theme: dark": "Tema: escuro", "click to change": "clique para trocar",
};

// Messages sent by the server (app/main.py).
const PT_SERVER = {
  "Invalid link. Use https://github.com/owner/repository or owner/repository.": "Link inválido. Use https://github.com/dono/repositorio ou dono/repositorio.",
  "Invalid link. Paste the full address, e.g. https://site.com/project": "Link inválido. Cole o endereço completo, ex.: https://site.com/projeto",
  "Incomplete GitHub link. Use https://github.com/owner/repository": "Link do GitHub incompleto. Use https://github.com/dono/repositorio",
  "Could not connect to GitHub: {error}": "Falha de conexão com o GitHub: {error}",
  "Repository not found on GitHub (or it is private and the token has no access).": "Repositório não encontrado no GitHub (ou é privado e o token não tem acesso).",
  "GitHub token invalid or expired. Check the .env file.": "Token do GitHub inválido ou expirado. Confira o arquivo .env.",
  "GitHub API rate limit reached. Try again later.": "Limite de requisições da API do GitHub atingido. Tente mais tarde.",
  "GitHub error ({code}).": "Erro do GitHub ({code}).", "Unexpected response from GitHub when listing releases.": "Resposta inesperada do GitHub ao listar as releases.", "Unexpected error: {error}": "Erro inesperado: {error}",
  "Could not read the page (the link is still saved).": "Não foi possível ler a página (o link continua salvo).", "Description too long (maximum {n} characters).": "Descrição muito longa (máximo {n} caracteres).",
  "Repository not found.": "Repositório não encontrado.", "Unsupported image format. Use PNG, JPG, WEBP or GIF.": "Formato de imagem não suportado. Use PNG, JPG, WEBP ou GIF.", "Image too large (maximum 5 MB).": "Imagem muito grande (máximo 5 MB).",
  "The image link must start with http:// or https://": "O link da imagem deve começar com http:// ou https://", "Could not download the image (HTTP {code}).": "Não foi possível baixar a imagem (HTTP {code}).",
  "Could not download the image from this link.": "Não foi possível baixar a imagem desse link.", "The link does not point to a PNG, JPG, WEBP or GIF image.": "O link não aponta para uma imagem PNG, JPG, WEBP ou GIF.",
  "Enter a name.": "Informe um nome.", "This link has already been added.": "Esse link já está cadastrado.", "Enter the category name.": "Informe o nome da categoria.",
  "Category name too long (maximum 40 characters).": "Nome da categoria muito longo (máximo 40 caracteres).", "Invalid color.": "Cor inválida.", "A category with this name already exists.": "Já existe uma categoria com esse nome.", "Category not found.": "Categoria não encontrada.",
  "Repository social image": "Imagem de divulgação do repositório", "Owner avatar": "Avatar do dono", "README image": "Imagem do README", "Site social image": "Imagem de divulgação do site", "Site icon": "Ícone do site",
  "Nothing found for \"{query}\" on Wikipedia; showing results for \"{used}\".": "Nada encontrado para \"{query}\" na Wikipédia; mostrando resultados para \"{used}\".",
  "Wikipedia/Wikimedia refused the search. Set WIKIMEDIA_CONTACT in the .env file and restart the app.": "A Wikipédia/Wikimedia recusou a busca. Preencha WIKIMEDIA_CONTACT no arquivo .env e reinicie o app.",
  "{file}: GitHub answered HTTP {code}": "{file}: o GitHub respondeu HTTP {code}", "Release not found.": "Release não encontrada.", "Download not found.": "Download não encontrado.",
  "This folder is outside the downloads folder.": "Pasta fora da pasta de downloads.", "Folder not found (was it deleted?).": "Pasta não encontrada (foi apagada?).", "Invalid folder for cleanup: {path}": "Pasta inválida para limpeza: {path}",
  "{folder} is being downloaded right now.": "{folder} está sendo baixada agora.", "Could not move the files to the Recycle Bin: {error}": "Não foi possível mover para a Lixeira: {error}",
  "Could not open a file manager. The folder is: {path}": "Não foi possível abrir o gerenciador de arquivos. A pasta é: {path}",
  "Windows could not move the files to the Recycle Bin (code {code}). Is a file open?": "O Windows não conseguiu mover para a Lixeira (código {code}). Algum arquivo está aberto?",
  "Request blocked: it did not come from the app itself.": "Requisição bloqueada: ela não veio do próprio app.",
};

const LANG = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem("rr.lang"));
    if (saved === "pt" || saved === "en") return saved;
  } catch { /* use the browser language */ }
  return navigator.language.toLowerCase().startsWith("pt") ? "pt" : "en";
})();
const LOCALE = LANG === "pt" ? "pt-BR" : "en-US";

function fill(text, vars) {
  return text.replace(/\{(\w+)\}/g, (all, key) => (key in vars ? vars[key] : all));
}

function t(text, vars = {}) {
  return fill((LANG === "pt" && PT[text]) || text, vars);
}

/** Translates a finished server message, recovering the values from its template. */
function tServer(msg) {
  if (LANG !== "pt" || !msg) return msg;
  if (PT_SERVER[msg]) return PT_SERVER[msg];
  for (const [template, translated] of Object.entries(PT_SERVER)) {
    if (!template.includes("{")) continue;
    const pattern = template.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{(\w+)\}/g, "(?<$1>.+)");
    const match = msg.match(new RegExp(`^${pattern}$`, "s"));
    if (match) return fill(translated, match.groups);
  }
  return msg;
}

/** Translates the fixed texts of index.html. */
function translatePage() {
  document.documentElement.lang = LOCALE;
  if (LANG !== "pt") return;
  document.querySelectorAll("[data-i18n]").forEach((el) => { el.innerHTML = t(el.innerHTML.trim()); });
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const text = node.data.trim();
    if (PT[text]) node.data = node.data.replace(text, () => PT[text]);
  }
  document.querySelectorAll("[title], [placeholder], [aria-label]").forEach((el) => {
    for (const attr of ["title", "placeholder", "aria-label"]) {
      if (el.hasAttribute(attr)) el.setAttribute(attr, t(el.getAttribute(attr)));
    }
  });
}
