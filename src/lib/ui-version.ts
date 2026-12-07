/**
 * Новая версия сайта открывается всем; кто привык к прежней, возвращает её кнопкой в полосе вверху страницы.
 * Выбор лежит в cookie; на <html> ставится data-ui="new", от него зависят стили (app/ui-new.css), меню и главная.
 */
export const UI_COOKIE = "f16_ui";
export const isNewUi = (v: unknown) => v !== "old";
