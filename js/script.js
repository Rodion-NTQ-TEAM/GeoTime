// ============================================================
//  Элементы DOM
// ============================================================
const locationInput = document.getElementById('locationInput');
const searchBtn = document.getElementById('searchBtn');
const geoBtn = document.getElementById('geoBtn');
const refreshBtn = document.getElementById('refreshBtn');
const themeToggle = document.getElementById('themeToggle');

const resultCard = document.getElementById('result');
const locationName = document.getElementById('locationName');
const timezone = document.getElementById('timezone');
const currentTime = document.getElementById('currentTime');
const utcOffset = document.getElementById('utcOffset');

const loader = document.getElementById('loader');
const errorDiv = document.getElementById('error');

// ============================================================
//  Состояние
// ============================================================
let currentData = null;
let localInterval = null;
let theme = localStorage.getItem('theme') || 'light';

// ============================================================
//  Тема
// ============================================================
function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    themeToggle.textContent = theme === 'dark' ? '☀️' : '🌙';
    localStorage.setItem('theme', theme);
}
applyTheme(theme);

themeToggle.addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme');
    const newTheme = current === 'light' ? 'dark' : 'light';
    applyTheme(newTheme);
});

// ============================================================
//  UI helpers
// ============================================================
function showLoader() {
    loader.classList.remove('hidden');
    resultCard.classList.add('hidden');
    errorDiv.classList.add('hidden');
}

function hideLoader() {
    loader.classList.add('hidden');
}

function showError(message) {
    errorDiv.textContent = message;
    errorDiv.classList.remove('hidden');
    resultCard.classList.add('hidden');
    hideLoader();
}

function showResult(data) {
    hideLoader();
    errorDiv.classList.add('hidden');
    resultCard.classList.remove('hidden');

    currentData = data;
    locationName.textContent = data.location || '—';
    timezone.textContent = data.timezone || '—';

    // Если utc_offset нет, пробуем вычислить из timezone или ставим прочерк
    let offset = data.utc_offset;
    if (!offset) {
        offset = 'UTC?'; // или можно вычислить по timezone, но это сложно
    }
    utcOffset.textContent = offset;

    startLocalClock(data.current_time, offset);
}

// ============================================================
//  Локальные часы
// ============================================================
function startLocalClock(isoString, offsetStr) {
    let offsetHours = 0;
    if (offsetStr) {
        const match = offsetStr.match(/([+-]?\d{2}):(\d{2})/); // знак может отсутствовать
        if (match) {
            const sign = match[1].startsWith('-') ? -1 : 1;
            const hours = parseInt(match[1].replace(/[+-]/, ''), 10);
            const minutes = parseInt(match[2], 10);
            offsetHours = sign * (hours + minutes / 60);
        }
    }

    const baseTime = new Date(isoString);
    if (isNaN(baseTime.getTime())) {
        currentTime.textContent = new Date().toLocaleTimeString('ru-RU', { hour12: false });
        return;
    }

    function updateClock() {
        const now = new Date();
        const diffMs = now - baseTime;
        const localMs = baseTime.getTime() + diffMs + offsetHours * 3600000;
        const localDate = new Date(localMs);
        currentTime.textContent = localDate.toLocaleTimeString('ru-RU', { hour12: false });
    }

    updateClock();
    if (localInterval) clearInterval(localInterval);
    localInterval = setInterval(updateClock, 1000);
}

// ============================================================
//  Запрос времени по координатам (timeapi.io)
// ============================================================
async function fetchTimeByCoords(lat, lon, city) {
    showLoader();
    try {
        const resp = await fetch(`https://timeapi.io/api/Time/current/coordinate?latitude=${lat}&longitude=${lon}`);
        if (!resp.ok) throw new Error(`Ошибка ${resp.status}`);
        const data = await resp.json();
        // timeapi.io может вернуть utcOffset с плюсом или без
        let offset = data.utcOffset || null;
        // если offset нет, но есть timeZone, можно попробовать получить через Intl (браузерный API)
        if (!offset && data.timeZone) {
            try {
                const date = new Date(data.dateTime);
                const tzDate = new Date(date.toLocaleString('en-US', { timeZone: data.timeZone }));
                const diffMs = date - tzDate;
                const diffHours = -diffMs / 3600000;
                const sign = diffHours >= 0 ? '+' : '-';
                const absH = Math.floor(Math.abs(diffHours));
                const absM = Math.round((Math.abs(diffHours) - absH) * 60);
                offset = `${sign}${String(absH).padStart(2, '0')}:${String(absM).padStart(2, '0')}`;
            } catch (e) {
                // fallback
            }
        }
        showResult({
            location: city || `${lat.toFixed(2)}, ${lon.toFixed(2)}`,
            timezone: data.timeZone || data.timezone,
            utc_offset: offset || 'UTC?',
            current_time: data.dateTime,
            source: 'timeapi.io'
        });
        if (city) localStorage.setItem('lastLocation', city);
    } catch (err) {
        showError('Не удалось получить время: ' + err.message);
    }
}

// ============================================================
//  Геокодинг города → координаты (open-meteo)
// ============================================================
async function geocodeCity(city) {
    const resp = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=ru`);
    if (!resp.ok) throw new Error('Геокодинг не отвечает');
    const data = await resp.json();
    if (!data.results || data.results.length === 0) throw new Error('Город не найден');
    const res = data.results[0];
    return {
        lat: res.latitude,
        lon: res.longitude,
        name: res.name || city
    };
}

// ============================================================
//  Поиск по введённому городу
// ============================================================
async function fetchTime(location) {
    if (!location || location.trim() === '') {
        showError('Пожалуйста, введите город');
        return;
    }
    try {
        const geo = await geocodeCity(location.trim());
        await fetchTimeByCoords(geo.lat, geo.lon, geo.name);
    } catch (err) {
        showError('Не удалось получить время: ' + err.message);
    }
}


// ============================================================
//  Определение по GPS (браузер) → координаты → время
// ============================================================
function locateByGPS() {
    if (!navigator.geolocation) {
        showError('Ваш браузер не поддерживает геолокацию');
        return;
    }
    showLoader();
    navigator.geolocation.getCurrentPosition(
        (pos) => {
            const { latitude, longitude } = pos.coords;
            // Узнаём город для красоты (не обязательно для времени)
            fetch(`https://geocoding-api.open-meteo.com/v1/search?latitude=${latitude}&longitude=${longitude}&count=1&language=ru`)
                .then(resp => resp.json())
                .then(geoData => {
                    const city = geoData.results?.[0]?.name || `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`;
                    fetchTimeByCoords(latitude, longitude, city);
                })
                .catch(() => {
                    fetchTimeByCoords(latitude, longitude, `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`);
                });
        },
        (err) => {
            showError('Ошибка GPS: ' + err.message);
        },
        { enableHighAccuracy: true, timeout: 8000 }
    );
}

// ============================================================
//  Обработчики событий
// ============================================================
searchBtn.addEventListener('click', () => fetchTime(locationInput.value));
locationInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') fetchTime(locationInput.value);
});
geoBtn.addEventListener('click', locateByGPS);

refreshBtn.addEventListener('click', () => {
    if (locationInput.value) {
        fetchTime(locationInput.value);
    } else {
        locateByIP();
    }
});

// ============================================================
//  Автоопределение при загрузке
// ============================================================
window.addEventListener('load', () => {
    const saved = localStorage.getItem('lastLocation');
    if (saved) {
        locationInput.value = saved;
        fetchTime(saved);
    } else {
        locateByIP();
    }
});