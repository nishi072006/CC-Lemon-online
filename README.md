# CCレモン オンライン v1.4.0

## 起動

```bash
npm install
npm start
```

`public/index.html` がゲーム画面、`server.js` がWebSocket対戦サーバーです。既存の画像・音声素材は、これまでどおり `public/assets/` 以下に配置してください。

## 更新内容

- レモン渡しの数量指定を－／＋カウンターに変更。
- レモン渡しの演出画像を `/assets/img/lemon_gift.png` に設定（画像がない場合は仮絵にフォールバック）。
- チーム戦の足元に `floor_you.png`／`floor_opp.png` を配置。
- 味方を守ったバリアー／ミラーが、攻撃演出と同時に守る味方の位置へ移動。
- コマンド欄左列の高さを「レモン3：1レモン渡し」に変更。
- マルチ終了後、「もう一度」と「ルールを変えてもう一度」を選択可能。
- 全参加者の選択が揃い、1人でもルール変更を選ぶと部屋主だけがルールを確定可能。参加者側には読み取り専用の設定画面を表示し、部屋主の変更をリアルタイムで反映。
- タイマン／ダブル／トリプル間の変更に対応。乱闘は部屋の参加者・CPU構成を維持してルールを変更。

## 追加画像

- レモン渡し: `public/assets/img/lemon_gift.png`
- チーム戦の床: `public/assets/img/floor_you.png` と `public/assets/img/floor_opp.png`
