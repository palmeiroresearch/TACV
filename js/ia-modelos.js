'use strict';
const IAModels = {
  "anatomia": {
    "size": 89229638,
    "sha": "65437eb9ce4172a41fa936e1aa09007712172ada3cc28aa37ee93361c7581df8",
    "part": 16777216,
    "base": "anatomia-65437eb9ce41",
    "epoch": 15,
    "classes": [
      "ventriculos",
      "linea_media",
      "sangre"
    ],
    "thresholds": [
      0.4,
      0.5,
      0.3
    ],
    "shift": {
      "center": [
        1.3457294144484462,
        2.286923422176055,
        6.668819159777745,
        10.422084466232993,
        1.5623322770461263,
        1.295220922834082
      ],
      "scale": [
        0.835586036156899,
        1.5640137100610436,
        4.353011484612803,
        4.24092303913584,
        0.900873428688047,
        0.8260254830294781
      ],
      "weights": [
        -0.26160111429316624,
        0.20726470882508816,
        0.29252992392773736,
        0.7117460672671007,
        0.3325375874168786,
        0.5746924662898685,
        0.33705860500623175
      ],
      "threshold": 0.5,
      "fit_cases": 50
    },
    "blocks": [
      "30f366baefdcc207add216222038757eafcca77f2f0b361df10d66912ebd02d5",
      "8cf0e8afefe3ad4c05f5de309d654e965936cbcf95a2f69885ca07ffebaedce8",
      "539fcce2328d78ae9f6a0cab07196d3544a377ab9fe4d201c969e902344322c0",
      "b8e63ebfe84f428e2cd242e17c0b59292fbb1196cec7ba8bca5f168098ae0813",
      "4cf7154ed6a1a076c4625040dbef17c3688e4329684f5735e16ba3901158cf80",
      "f918fd8538e1c75677593b2cc5115f8644314fb79dfbc67609572c8efc23d560"
    ]
  },
  "infarto": {
    "size": 89229638,
    "sha": "8d5b75805a3b0960f1884918533e4959a2046b8f698351537a8b1a40ce20e5f6",
    "part": 16777216,
    "base": "infarto-8d5b75805a3b",
    "epoch": 18,
    "classes": [
      "infarto_visible",
      "agudo",
      "remoto"
    ],
    "thresholds": [
      0.5,
      0.5,
      0.4
    ],
    "blocks": [
      "a33758396480492eb7005fac6459fcd0131b60935c79be4e6a98e667eec112b2",
      "a8a4e7ea0a7fdb03836374154da6fb51cd592caf5996f97db2b92eb8f4ee52c8",
      "0a03d5dfd47ec121dd9200d96d32ae1f91ea7f1edb58a8ff0f91786853a5e456",
      "034694fcb0e6067ea753dc3487576e086861779359657f34a4a72cc9713eadf2",
      "4d359882b2e95ac28a7fee1757489649f94bc97696c976d3e9e3004659515b0a",
      "2bde67f3d547507801cc6f9c0e2918fb6f73ce00325f497b1429570eea22607e"
    ]
  },
  "infarto320": {
    "size": 89229638,
    "sha": "52b27a401aa28657bfcc876c056276dc79828c334666240e33afe1766bbcdbb7",
    "part": 16777216,
    "base": "infarto320-52b27a401aa2",
    "epoch": 18,
    "classes": [
      "infarto_visible",
      "agudo",
      "remoto"
    ],
    "thresholds": [
      0.55,
      0.45,
      0.6
    ],
    "blocks": [
      "b94f9f48559bfa24050ec841d5d850f57e15b6b7e5d2b5d0c9ec5f4898131e86",
      "7c8076de28a05f712a21ce17e51935208d64f3826529587d1e6ac24056aeb82e",
      "0cd422e3db0588d9a4e8f5ba8d4667f366830d6b36365bbcbe5eae44e4d26369",
      "4c0f2951bce4bc07c9274cbeb4837fb266b15faf104c84c16a3804831c5d4a49",
      "6f31be79fcfd4eefb8010795daf8ed27fc697a559827eb08a60b17336ff6eb41",
      "d7a0e1ea167080ce425bb4e4eb6cc051b2c94fa749931b185288c69b07825a98"
    ],
    "side": 320
  }
};
