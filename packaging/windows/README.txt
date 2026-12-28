OpenMouse + 角度アシスト（非公式の改変版）
==========================================

マウスとキーボードの設定を、メーカーのソフトなしで見たり変えたりするソフトです。
OpenMouse に「角度アシスト」（マウスを持つ角度を測って、設定まで書き込む機能）と、
キーボード Luminkey Magger68 の設定表示を加えてあります。

■ 使い方
1. zip を右クリックして「すべて展開」します（zip の中から直接開くと動きません）。
2. 「OpenMouse-Angle.exe」をダブルクリックします。
3. 開いた画面で「デバイスを追加」を押し、マウスかキーボードを選びます。
4. 英語で表示されたら、画面左下の Settings → Language で「日本語」を選びます。

終わるときは、画面右下（時計の近く）のアイコンを右クリックして「終了」を選びます。

■ 「Windows によって PC が保護されました」と出たら
この exe には有料の署名を付けていないため、警告が出ることがあります。
もらった相手を信頼できるときだけ、「詳細情報」→「実行」で開いてください。
中身が気になる場合は、source フォルダにソースがすべて入っています。

■ 必要なもの
・Windows 10 / 11
・Google Chrome か Microsoft Edge（Edge は Windows に最初から入っています）
・管理者権限もインストールも不要です。消すときはフォルダごと削除してください。

■ マウスの角度の測り方
マウスを開くと、「概要」に「角度アシスト」があります（角度の設定に対応した機種だけ）。
角度補正（Angle Snap）をオフにしてから測ってください。

■ 知っておいてほしいこと
・設定の変更は、マウス本体に書き込まれます。変える前に、今の値を控えておくと安心です。
・メーカーのソフトは閉じてから使ってください。
・LAMZU PARO への角度の書き込みは、仮想のマウスでの確認までです。
・Magger68 は表示専用で、キーボードには何も書き込みません。
・画像やお知らせを取りに、openmouse.app や GitHub などへ接続することがあります。
・OpenMouse プロジェクトの制作・サポートではありません。この版の不具合を、
  元の OpenMouse へ報告しないでください。無保証です。

■ ライセンス
GNU AGPL-3.0（LICENSE.txt）。自由に使い、配れます。
配るときは、この zip を中身を変えずに渡してください。変えて配るときは、
変えたことと日付を書き、変更後のソースも一緒に渡す必要があります。
使っている部品のライセンスは THIRD-PARTY-NOTICES.txt、ソースは source フォルダにあります。

改変版: https://github.com/ogd328/openmouse
元のソフト: https://github.com/OpenMouse-Project/openmouse


English
-------
Unofficial modified version of OpenMouse with Angle assist (measures how you hold the
mouse and writes the angle tuning that levels your swipes) and a view of the Luminkey
Magger68's settings.

1. Extract the whole zip.
2. Open OpenMouse-Angle.exe. Needs Windows 10/11 and Chrome or Edge.
3. Choose "Add device" and pick your mouse or keyboard.
To quit, right-click the icon near the clock and choose Exit.

The exe is not signed, so Windows may warn you. It serves the app folder to this PC only.
Settings you change are stored in the mouse. No warranty. Not made or supported by the
OpenMouse project, so please don't report problems with this version there.
License: GNU AGPL-3.0 (LICENSE.txt). Complete source is in the source folder.
