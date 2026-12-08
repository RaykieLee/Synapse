import type {Locale} from 'date-fns';
import {zhCN} from 'date-fns/locale';

/**
 * `utils/utils` 中 `getDatePickerLocalesForDateFns` 的独立应用实现。
 *
 * 原实现通过 webpack 动态 `require` 加载 date-fns locale；
 * 本应用与 Mattermost 一致固定使用 zh-CN，因此直接静态引入即可（Vite 下无需 glob）。
 */
export function getDatePickerLocalesForDateFns(
    locale: string,
    loadedLocales: Record<string, Locale>,
): Record<string, Locale> {
    if (locale && !loadedLocales[locale]) {
        loadedLocales[locale] = locale === 'zh-CN' ? zhCN : (loadedLocales.en || zhCN);
    }
    return loadedLocales;
}
