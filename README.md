# CCレモン（ダブル・トリプル／レモン譲渡対応版）

## 起動方法

```bash
npm install
npm start
```

既定ではポート `3000` で起動します。`PORT` 環境変数で変更できます。

## 配置

- `server.js` をプロジェクト直下に配置します。
- `public/index.html` がゲーム画面です。
- 元のプロジェクトに `public/assets/` がある場合は、そのディレクトリをこの `public/` にそのままコピーしてください。HTMLは既存の画像・フォントパスを引き続き参照します。画像が見つからない場合は従来どおり2×2の黒・ピンクの仮ドットにフォールバックします。

## モード

### ソロ vs CPU

設定画面の「バトル形式」からタイマン・ダブル・トリプルを選べます。ダブルは2対2、トリプルは3対3で、プレイヤーが自分の陣営のキャラクターをすべて操作します。

### マルチ対戦

マルチメニューの「タイマン」から「ロビーを作る」に進むと、ルール設定画面でタイマン・ダブル・トリプルを選べます。対戦相手は発行された部屋コードで参加します。ダブルは2対2、トリプルは3対3で、各プレイヤーが自分の陣営の生存キャラクター全員を操作します。

「乱闘」は従来どおり独立したモードです。

## 共通ルール・追加機能

- ダブル／トリプルでは毎ターン、生存している自陣キャラクター全員に個別のコマンドを選択します。
- ピストル／かめはめ波は相手陣営の生存キャラクターを指定するか「ランダム」を選べます。
- バリアー／ミラーは自分または味方の生存キャラクターを防御対象に指定できます。味方を対象にした場合、行動者自身は守られません。
- 陣営の生存キャラクターが0人になった時点で敗北です。
- 陣営の生存キャラクターが1人になると背水の陣になります。生存者の名前の横に黒・ピンクの2×2ドットを表示します。
- 背水の陣では消費レモンを半分にします（2→1、4→2）。元々1のバリアーは1のまま、レモンのチャージは0です。
- 「レモンを譲渡」から、所持レモンの範囲内で任意の数を指定し、敵・味方の生存キャラクターに譲渡できます。受け取ったレモンは次のターンから使用できます。
- シングルのコマンド欄は左上にレモン、左下にレモン譲渡、右側に残り4コマンドを2×2で配置します。
- ダブル／トリプル／乱闘のステータス枠は、名前・残機・レモン数に合わせて幅を詰めています。
- オンラインのターン判定・消費レモン・譲渡・防御・勝敗判定はサーバー側で処理します。

## v1.3 UI customization

In `public/index.html`, edit the following CSS variables near the top of `:root`:

```css
--multi-status-width:11em; /* shared status panel width for brawl/double/triple */
--backwater-text-color:#ffdf35; /* Backwater popup text color */
```

Increase or decrease `--multi-status-width` to tune the name/lemon/lives panels in brawl, double, and triple battles. Change `--backwater-text-color` to any CSS color value (for example `#ffffff`, `red`, or `rgb(255 220 80)`).

The command panel keeps Lemon and Lemon Pass on the left, with Pistol, Barrier, Mirror, and Kamehameha restored to a vertical stack on the right. Lemon Pass uses the same black/magenta 2×2 placeholder sprite system as the other commands.

When a team first drops to one surviving fighter, that fighter receives the Backwater icon, a short `背水の陣` popup above their character, and the message `（キャラ名）は ピンチになって 力が みなぎった`. The popup color is controlled by `--backwater-text-color`.
