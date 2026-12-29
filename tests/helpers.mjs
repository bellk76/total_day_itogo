// Общие помощники для тестов: временный каталог хранилища и сброс модулей.
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

/** Создаёт временный каталог и возвращает его путь (хранилище читает TOTAL_DAY_DATA_DIR). */
export async function makeTempDataDir(prefix = 'total-day-test-') {
  const dir = await mkdtemp(path.join(tmpdir(), prefix))
  return dir
}

/** Удаляет временный каталог (в конце теста). */
export async function removeTempDataDir(dir) {
  await rm(dir, { recursive: true, force: true })
}

/** Готовит каталог хранилища с заранее записанным JSON. */
export async function prepareStore(dataDir, data) {
  await mkdir(dataDir, { recursive: true })
  await writeFile(path.join(dataDir, 'total-day.json'), JSON.stringify(data, null, 2) + '\n', 'utf8')
}

/** Импортирует модуль хранилища с подменённым путём к данным. */
export async function importStore(dataDir) {
  process.env.TOTAL_DAY_DATA_DIR = dataDir
  const mod = await import(`../lib/store.mjs?dir=${encodeURIComponent(dataDir)}`)
  return mod
}
