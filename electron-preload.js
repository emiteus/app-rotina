// Arquivo de preload - fornece APIs seguras do Electron para o renderer
const { contextBridge, ipcRenderer } = require('electron');
// Preload roda isolado: so pode importar 'electron'. Importar outro arquivo derruba tudo aqui, sem aviso na tela.
const versao = (process.argv.find((a) => a.startsWith('--rotina-versao=')) || '').split('=')[1] || '';

contextBridge.exposeInMainWorld('electron', {
  appVersion: versao,
  webBuild: '100',
  platform: process.platform,
  isDesktop: true,
  semMoldura: true, // a janela nao tem a barra do Windows; a pagina abre espaco para os botoes
  auth: {
    getSavedLogin: () => ipcRenderer.invoke('auth:getSavedLogin'),
    hasStoredPassword: () => ipcRenderer.invoke('auth:hasStoredPassword'),
    getStoredPassword: () => ipcRenderer.invoke('auth:getStoredPassword'),
    saveCredentials: (login, senha) => ipcRenderer.invoke('auth:saveCredentials', login, senha),
    clearCredentials: () => ipcRenderer.invoke('auth:clearCredentials'),
    recriarJanela: () => ipcRenderer.invoke('auth:recriarJanela')
  }
});
