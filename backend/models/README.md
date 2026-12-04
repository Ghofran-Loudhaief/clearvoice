# Modèle de réduction de bruit

`bd.rnnn` est un modèle RNNoise (voix / bruits enregistrés) utilisé par le
filtre `arnndn` de FFmpeg. Il provient du dépôt public
<https://github.com/GregorR/rnnoise-models> (modèle « beguiling-drafter »).
Consultez ce dépôt pour ses conditions d'utilisation avant toute redistribution.

Le traitement est entièrement local : aucun audio n'est envoyé à un service externe.

`dtln_1.onnx` et `dtln_2.onnx` forment le modèle DTLN (« Dual-signal Transformation
LSTM Network », Nils L. Westhausen), publié sous licence MIT dans le dépôt
<https://github.com/breizhn/DTLN>. Il est utilisé pour les niveaux « Équilibré » et
« Intense » ; RNNoise sert au niveau « Léger », aux aigus, et de secours.
