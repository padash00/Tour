/**
 * Новая версия сайта рядом с прежней: игрок включает её сам полосой вверху страницы и так же возвращается.
 * Выбор лежит в cookie; на <html> ставится data-ui="new", от него зависят стили (app/ui-new.css), меню и главная.
 */
export const UI_COOKIE = "f16_ui";
export const isNewUi = (v: unknown) => v === "new";
