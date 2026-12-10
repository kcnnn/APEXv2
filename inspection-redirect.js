const legacyStage = document.documentElement.dataset.stage;
const legacyItem = new URLSearchParams(location.search).get('item');
const stage = legacyStage === 'elevation'
    ? ['front', 'right', 'rear', 'left'][Number(legacyItem)] || 'front'
    : legacyStage;
location.replace('inspection-workspace.html?' + new URLSearchParams({ stage }));
