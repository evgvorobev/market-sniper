// selectors.js — селекторы для страниц Wildberries и Ozon.
//
// Площадки меняют разметку часто, а проверить её из среды разработки нельзя:
// WB отдаёт роботу 403/498, Ozon — антибот. Поэтому селекторы вынесены в отдельный
// файл: если сбор перестал находить цены, правится только он, логика не трогается.
//
// Как чинить: открыть страницу, F12 → Elements, найти карточку товара, скопировать
// класс/атрибут в нужное поле. Пустой массив означает «не искать по этому селектору».
var MS_SELECTORS = {
  wildberries: {
    // Выдача/поиск: карточки товаров.
    list: {
      card: ['article.product-card', '[data-testid="product-card"]'],
      link: ['a.product-card__link', 'a[href*="/catalog/"]'],
      shop: ['.product-card__brand-wrap', '.product-card__brand'],
      name: ['.product-card__name', '.product-card__brand'],
      price: ['.price__lower-price', 'ins.price__lower-price', '.price__wrap ins'],
      priceOld: ['.price__old', '.price__wrap del', 'del'],
      rating: ['[class*="rating"]', '.address-rate-mini'],
      reviews: ['[class*="review-count"]', '[class*="feedback"]']
    },
    // Страница товара.
    card: {
      title: ['h1.product-page__title', 'h1'],
      shop: ['.seller-info__name', 'a[href*="/seller/"]'],
      brand: ['.product-page__header-brand', 'a[href*="/brands/"]'],
      price: ['.price-block__final-price', '.price-block__price', 'ins'],
      priceOld: ['.price-block__old-price', 'del'],
      rating: ['.product-review__rating', '[class*="rating"]'],
      reviews: ['.product-review__count-review', '[class*="count-review"]'],
      delivery: ['.product-delivery__date', '[class*="delivery"]']
    }
  },
  ozon: {
    list: {
      card: ['.tile-root', 'div[data-widget="searchResultsV2"] .tile-root'],
      link: ['a[href*="/product/"]'],
      shop: [],
      name: ['span[class*="tsBody500Medium"]', 'a[href*="/product/"]'],
      price: ['span[class*="tsHeadline500Medium"]', '[class*="price"]'],
      priceOld: ['span[class*="tsBodyControl400Small"]', 'del'],
      rating: ['span[class*="tsBodyControl400Small"]', '[class*="rating"]'],
      reviews: ['span[class*="tsBodyControl400Small"]', '[class*="review"]']
    },
    card: {
      title: ['h1'],
      shop: ['a[href*="/seller/"]', '[data-widget="webCurrentSeller"]'],
      brand: ['a[href*="/brand/"]', '[data-widget="webBrand"]'],
      price: ['div[data-widget="webPrice"]', '[data-widget="webPrice"]'],
      priceOld: ['div[data-widget="webPrice"] del', '[class*="old"]'],
      rating: ['[data-widget="webReviewProductScore"]', '[class*="rating"]'],
      reviews: ['[data-widget="webReviewProductScore"]', '[class*="review"]'],
      delivery: ['[data-widget="webDelivery"]']
    }
  }
};
