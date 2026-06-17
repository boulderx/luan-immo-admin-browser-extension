const api = typeof browser !== 'undefined' ? browser : chrome;

const apiUrlInput  = document.getElementById('apiUrl');
const apiTokenInput = document.getElementById('apiToken');
const btnSave      = document.getElementById('btnSave');
const status       = document.getElementById('status');

// Load saved settings
api.storage.sync.get(['apiUrl', 'apiToken']).then((result) => {
    if (result.apiUrl)   apiUrlInput.value   = result.apiUrl;
    if (result.apiToken) apiTokenInput.value = result.apiToken;
});

btnSave.addEventListener('click', () => {
    const apiUrl   = apiUrlInput.value.trim().replace(/\/$/, '');
    const apiToken = apiTokenInput.value.trim();

    api.storage.sync.set({ apiUrl, apiToken }).then(() => {
        status.classList.add('visible');
        setTimeout(() => status.classList.remove('visible'), 2500);
    });
});
